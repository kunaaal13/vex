import type { DeleteBotInput } from "@vex/core/bots/schema"
import {
  BrowserProfile,
  EMPTY_PROFILE,
  mergeProfiles,
  pickSites,
  tidyProfile,
} from "@vex/core/browser/browser-profile"
import type {
  SetBrowserSiteBotsInput,
  ForgetBrowserSiteInput,
  SaveBrowserSitesInput,
  RefreshBrowserSitesInput,
} from "@vex/core/browser/schema"
import { type BrowserSite } from "@vex/core/browser/schema"
import { BrowserSiteRow } from "@vex/server/database/user-hub"
import { openWithAny, type Sealed, seal } from "@vex/server/vault/sealing"
import { type Agent } from "agents"

/** Capabilities used by the browser workflows. */
export interface HubBrowserDependencies {
  sql: Agent<Env>["sql"]
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">
  key(): Promise<CryptoKey>
  openingKeys(): Promise<CryptoKey[]>
}

interface OpenedBrowserSite extends Sealed {
  site: string
  profile: BrowserProfile
}

/** Owns this user's browser workflows and their local state. */
export class HubBrowser {
  private readonly pendingSiteSaves = new Map<string, symbol>()

  constructor(private readonly deps: HubBrowserDependencies) {}

  /** Saved browser sign-ins and the bots allowed each; never their cookies. */
  listBrowserSites(): BrowserSite[] {
    const rows = this.deps.sql<{
      site: string
      saved_at: number
      refreshed_at: number
      saved_by_bot: number
    }>`SELECT site, saved_at, refreshed_at, saved_by_bot FROM browser_sites ORDER BY site`

    const grants = this.deps.sql<{
      bot_id: number
      site: string
    }>`SELECT bot_id, site FROM bot_browser_sites`

    return rows.map((row) => ({
      site: row.site,
      savedAt: row.saved_at,
      refreshedAt: row.refreshed_at,
      savedByBotId: row.saved_by_bot,
      botIds: grants.flatMap((grant) => (grant.site === row.site ? [grant.bot_id] : [])),
    }))
  }

  /** Which bots' tabs start signed in to a saved site. */
  setBrowserSiteBots(input: SetBrowserSiteBotsInput): void {
    const { site, botIds } = input
    const known = new Set(this.deps.sql<{ id: number }>`SELECT id FROM bots`.map((bot) => bot.id))

    if (this.deps.sql`SELECT 1 FROM browser_sites WHERE site = ${site}`.length === 0) {
      throw new Error(`No saved sign-in for ${site}`)
    }

    this.deps.storage.transactionSync(() => {
      this.deps.sql`DELETE FROM bot_browser_sites WHERE site = ${site}`

      for (const botId of new Set(botIds)) {
        if (known.has(botId))
          this.deps.sql`INSERT INTO bot_browser_sites (bot_id, site) VALUES (${botId}, ${site})`
      }
    })

    this.pendingSiteSaves.delete(site)
  }

  /** Deletes a saved sign-in; tabs already open keep it until they close. */
  forgetBrowserSite(input: ForgetBrowserSiteInput): void {
    const { site } = input

    this.deps.storage.transactionSync(() => {
      this.deps.sql`DELETE FROM bot_browser_sites WHERE site = ${site}`
      this.deps.sql`DELETE FROM browser_sites WHERE site = ${site}`
    })

    this.pendingSiteSaves.delete(site)
  }

  /**
   * DO RPC from a BotAgent after the user finished a handoff: saves the tab's sign-in for each
   * site it went through and gives those sites to the bot. Returns the sites saved.
   */
  async saveBrowserSites(input: SaveBrowserSitesInput): Promise<string[]> {
    const { botId, sites, profile } = input
    const captured = BrowserProfile.parse(JSON.parse(profile))

    if (!this.hasBot(botId)) return []

    const candidates = [...new Set(sites)].flatMap((site) => {
      const part = pickSites(captured, new Set([site]))

      if (part.cookies.length === 0 && Object.keys(part.storage).length === 0) return []

      return [{ site, part, intent: Symbol() }]
    })
    const saved: string[] = []

    // Claim every actual site before opening any, so a later handoff can supersede this one.
    for (const { site, intent } of candidates) this.pendingSiteSaves.set(site, intent)

    try {
      for (const { site, part, intent } of candidates) {
        if (this.pendingSiteSaves.get(site) !== intent) continue

        const old = (await this.openSite(site)) ?? EMPTY_PROFILE

        if (this.pendingSiteSaves.get(site) !== intent) continue

        const committed = await this.storeSite(site, mergeProfiles(old, part), botId, intent)

        if (committed) saved.push(site)
      }

      return saved
    } finally {
      for (const { site, intent } of candidates) {
        if (this.pendingSiteSaves.get(site) === intent) this.pendingSiteSaves.delete(site)
      }
    }
  }

  /** DO RPC from a BotAgent whose tab is closing: keeps the sites it was given up to date. */
  async refreshBrowserSites(input: RefreshBrowserSitesInput): Promise<void> {
    const { botId, profile } = input
    const current = BrowserProfile.parse(JSON.parse(profile))

    for (const site of this.botSites(botId)) {
      const part = pickSites(current, new Set([site]))

      if (part.cookies.length === 0) continue

      const old = await this.readSealedSite(site)

      if (!old || old === "changed") continue

      const now = Date.now()
      const tidy = tidyProfile(mergeProfiles(old.profile, part), now)
      const sealed = await seal(
        await this.deps.key(),
        JSON.stringify(tidy),
        `browser_sites:${site}`,
      )

      // Closing a tab cannot replace a newer sign-in or write after its bot grant ends.
      this.deps.storage.sql.exec(
        `UPDATE browser_sites SET ciphertext = ?, iv = ?, refreshed_at = ?
         WHERE site = ? AND ciphertext = ? AND iv = ?
         AND EXISTS (SELECT 1 FROM bot_browser_sites WHERE bot_id = ? AND site = browser_sites.site)`,
        sealed.ciphertext,
        sealed.iv,
        now,
        site,
        old.ciphertext,
        old.iv,
        botId,
      )
    }
  }

  /** DO RPC from a BotAgent opening a tab: the sign-ins it may use (BrowserProfile JSON), or null. */
  async browserProfile(input: DeleteBotInput): Promise<string | null> {
    const { botId } = input
    const opened: OpenedBrowserSite[] = []

    for (const site of this.botSites(botId)) {
      const result = await this.readSealedSite(site).catch(() => null)

      if (result && result !== "changed") opened.push(result)
    }

    // Later opens can outlast a change to an earlier grant or saved sign-in.
    const profiles = opened.flatMap(({ site, profile, ciphertext, iv }) => {
      const current = this.deps.storage.sql
        .exec(
          `SELECT 1 FROM browser_sites JOIN bot_browser_sites USING (site)
          WHERE site = ? AND bot_id = ? AND ciphertext = ? AND iv = ?`,
          site,
          botId,
          ciphertext,
          iv,
        )
        .toArray()

      return current.length > 0 ? [profile] : []
    })

    if (profiles.length === 0) return null

    return JSON.stringify(tidyProfile(mergeProfiles(...profiles), Date.now()))
  }

  botSites(botId: number): string[] {
    return this.deps.sql<{
      site: string
    }>`SELECT site FROM bot_browser_sites WHERE bot_id = ${botId}`.map((row) => row.site)
  }

  /** A saved site's profile, or null; re-sealed with the new key during a rotation. */
  async openSite(site: string): Promise<BrowserProfile | null> {
    const opened = await this.readSealedSite(site)

    if (opened === "changed") return this.openSite(site)

    return opened?.profile ?? null
  }

  /** Opens one sealed version; reports a lost reseal without retrying. */
  private async readSealedSite(site: string): Promise<OpenedBrowserSite | "changed" | null> {
    const [row] = BrowserSiteRow.array().parse(
      this.deps.sql`SELECT * FROM browser_sites WHERE site = ${site}`,
    )

    if (!row) return null

    const context = `browser_sites:${site}`

    const { plaintext, keyIndex } = await openWithAny(
      await this.deps.openingKeys(),
      { ciphertext: row.ciphertext, iv: row.iv },
      context,
    )

    const profile = BrowserProfile.parse(JSON.parse(plaintext))

    if (keyIndex > 0) {
      const sealed = await seal(await this.deps.key(), plaintext, context)
      const updated = this.deps.storage.sql.exec(
        "UPDATE browser_sites SET ciphertext = ?, iv = ? WHERE site = ? AND ciphertext = ? AND iv = ?",
        sealed.ciphertext,
        sealed.iv,
        site,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 0) return "changed"

      return { site, profile, ...sealed }
    }

    return { site, profile, ciphertext: row.ciphertext, iv: row.iv }
  }

  private hasBot(botId: number): boolean {
    return this.deps.sql`SELECT 1 FROM bots WHERE id = ${botId}`.length > 0
  }

  /** Seals a site's profile, then commits the sign-in and grant only if the save is still current. */
  private async storeSite(
    site: string,
    profile: BrowserProfile,
    savedBy: number,
    intent: symbol,
  ): Promise<boolean> {
    const now = Date.now()
    const tidy = tidyProfile(profile, now)
    const sealed = await seal(await this.deps.key(), JSON.stringify(tidy), `browser_sites:${site}`)

    return this.deps.storage.transactionSync(() => {
      if (!this.hasBot(savedBy) || this.pendingSiteSaves.get(site) !== intent) return false

      this.deps.storage.sql.exec(
        `INSERT INTO browser_sites (site, ciphertext, iv, saved_by_bot, saved_at, refreshed_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (site) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv,
            saved_by_bot = excluded.saved_by_bot, saved_at = excluded.saved_at,
            refreshed_at = excluded.refreshed_at`,
        site,
        sealed.ciphertext,
        sealed.iv,
        savedBy,
        now,
        now,
      )
      this.deps
        .sql`INSERT OR IGNORE INTO bot_browser_sites (bot_id, site) VALUES (${savedBy}, ${site})`

      return true
    })
  }
}
