import type { BrowserProfile } from "@vex/core/browser/browser-profile"
import { ENGINES, type EngineProfile } from "@vex/core/engines/catalog"
import { CUSTOM_ENGINE_ID } from "@vex/core/engines/catalog"
import type { CustomProviderInput, CustomProviderSummary } from "@vex/core/engines/custom-provider"
import { hasKey, isNonEmptyString } from "@vex/core/utils/guards"
import type { RemoveApiKeyInput, SetApiKeyInput } from "@vex/core/vault/key-schema"
import {
  type ApiKeyProvider,
  ApiKeySummary,
  CloudflareGatewayCredential,
} from "@vex/core/vault/key-schema"
import { ApiKeyRow, CustomProviderRow } from "@vex/server/database/user-hub"
import { openWithAny, seal } from "@vex/server/vault/sealing"
import { deriveUserKey } from "@vex/server/vault/user-key"
import type { Agent } from "agents"

/** Sealed-context prefix for the custom endpoint, so its row opens nowhere else. */
const CUSTOM_CONTEXT = "custom_provider"

/** Capabilities used by the credentials workflows. */
export interface HubCredentialsDependencies {
  name: string
  sql: Agent<Env>["sql"]
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">
  env: Pick<Env, "MASTER_KEY"> & { MASTER_KEY_PREVIOUS?: string }
  openSite(site: string): Promise<BrowserProfile | null>
  refreshModels(engine: EngineProfile): void
  /** Proves a key against its preset's own path; null when it works or cannot be checked. */
  checkKey(provider: ApiKeyProvider, key: string): Promise<string | null>
}

/** Owns this user's credentials workflows and their local state. */
export class HubCredentials {
  private userKey: Promise<CryptoKey> | undefined

  constructor(private readonly deps: HubCredentialsDependencies) {}

  /** This user's sealing key, derived from MASTER_KEY once per instance. */
  key(): Promise<CryptoKey> {
    this.userKey ??= deriveUserKey(this.deps.env.MASTER_KEY, this.deps.name)

    return this.userKey
  }

  /** The optional secret `MASTER_KEY_PREVIOUS`, set only during a rotation (so not in `Env`). */
  private previousMasterKey(): string | null {
    const previous = hasKey(this.deps.env, "MASTER_KEY_PREVIOUS")
      ? this.deps.env.MASTER_KEY_PREVIOUS
      : null

    return isNonEmptyString(previous) ? previous : null
  }

  /**
   * Keys that may open a stored secret, current first. During a `MASTER_KEY` rotation the old one
   * is set as the optional secret `MASTER_KEY_PREVIOUS`.
   */
  async openingKeys(): Promise<CryptoKey[]> {
    const previous = this.previousMasterKey()

    return previous
      ? [await this.key(), await deriveUserKey(previous, this.deps.name)]
      : [await this.key()]
  }

  /** Re-seals every secret still sealed with the previous master key. Safe to run any time. */
  async resealOld(): Promise<void> {
    if (!this.previousMasterKey()) return

    const providers = this.deps.sql<{ provider: ApiKeyProvider }>`SELECT provider FROM api_keys`

    for (const { provider } of providers) await this.getApiKey(provider).catch(() => null)

    const sites = this.deps.sql<{ site: string }>`SELECT site FROM browser_sites`

    for (const { site } of sites) await this.deps.openSite(site).catch(() => null)

    await this.customCredential().catch(() => null)
  }

  async setApiKey(input: SetApiKeyInput): Promise<ApiKeySummary> {
    const { provider, key } = input
    const gateway =
      input.provider === "cloudflare-gateway" ? CloudflareGatewayCredential.parse(input) : null
    const refused = gateway ? null : await this.deps.checkKey(provider, key)

    // A provider that answers and refuses the key means the key is wrong: say so instead of
    // storing something the first turn will fail on. An unreachable provider is stored as it is.
    if (refused) throw new Error(refused)

    const summary = await this.storeKey(
      provider,
      gateway ? JSON.stringify(gateway) : key,
      key.slice(-4),
    )

    // A new key or login can see other models: drop the old lists, and fetch a CLI's list now so
    // the bot's model picker is ready by the time the user opens it.
    for (const engine of ENGINES.filter((candidate) => candidate.keyProvider === provider)) {
      this.deps.sql`DELETE FROM model_lists WHERE engine_id = ${engine.id}`

      if (engine.kind === "cli") this.deps.refreshModels(engine)
    }

    return summary
  }

  /**
   * A CLI rewrote its own login (it rotates its refresh token): store the new one in place of the
   * old, nothing else. DO RPC from the Sandbox after every CLI process.
   */
  async resealLogin(input: SetApiKeyInput): Promise<void> {
    const { provider, key } = input

    await this.storeKey(provider, key)
  }

  async storeKey(
    provider: ApiKeyProvider,
    key: string,
    last4 = key.slice(-4),
  ): Promise<ApiKeySummary> {
    const sealed = await seal(await this.key(), key, `api_keys:${provider}`)
    const summary: ApiKeySummary = { provider, last4, addedAt: Date.now() }

    this.deps.storage.sql.exec(
      `INSERT INTO api_keys (provider, ciphertext, iv, last4, added_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (provider) DO UPDATE SET
          ciphertext = excluded.ciphertext, iv = excluded.iv, last4 = excluded.last4, added_at = excluded.added_at`,
      provider,
      sealed.ciphertext,
      sealed.iv,
      summary.last4,
      summary.addedAt,
    )

    return summary
  }

  /** Stores the user's own endpoint: its URL, its model and its key, sealed together. */
  async setCustomProvider(input: CustomProviderInput): Promise<CustomProviderSummary> {
    const sealed = await seal(await this.key(), input.key, CUSTOM_CONTEXT)
    const summary: CustomProviderSummary = {
      baseUrl: input.baseUrl,
      model: input.model,
      last4: input.key.slice(-4),
      addedAt: Date.now(),
    }

    this.deps.storage.transactionSync(() => {
      this.deps.storage.sql.exec(
        `INSERT INTO custom_provider (id, base_url, model, ciphertext, iv, last4, added_at)
          VALUES (1, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET
            base_url = excluded.base_url, model = excluded.model, ciphertext = excluded.ciphertext,
            iv = excluded.iv, last4 = excluded.last4, added_at = excluded.added_at`,
        summary.baseUrl,
        summary.model,
        sealed.ciphertext,
        sealed.iv,
        summary.last4,
        summary.addedAt,
      )

      // The old endpoint's models no longer describe this engine.
      this.deps.storage.sql.exec("DELETE FROM model_lists WHERE engine_id = ?", CUSTOM_ENGINE_ID)
    })

    return summary
  }

  customProvider(): CustomProviderSummary | null {
    const [row] = this.customRow()

    return row
      ? { baseUrl: row.base_url, model: row.model, last4: row.last4, addedAt: row.added_at }
      : null
  }

  removeCustomProvider(): void {
    this.deps.storage.transactionSync(() => {
      this.deps.storage.sql.exec("DELETE FROM custom_provider WHERE id = 1")
      this.deps.storage.sql.exec("DELETE FROM model_lists WHERE engine_id = ?", CUSTOM_ENGINE_ID)
    })
  }

  /**
   * The endpoint's URL, model and key for this user's own BotAgents over DO RPC only. The key is
   * only ever handed out with the URL it was stored with.
   */
  async customCredential(): Promise<{
    baseUrl: string
    model: string
    apiKey: string
  } | null> {
    const [row] = this.customRow()

    if (!row) return null

    const { plaintext, keyIndex } = await openWithAny(
      await this.openingKeys(),
      { ciphertext: row.ciphertext, iv: row.iv },
      CUSTOM_CONTEXT,
    )

    // Sealed with the previous master key (a rotation is under way): seal it again with the new
    // one, unless another write replaced the row while it was being opened.
    if (keyIndex > 0) {
      const sealed = await seal(await this.key(), plaintext, CUSTOM_CONTEXT)

      const updated = this.deps.storage.sql.exec(
        "UPDATE custom_provider SET ciphertext = ?, iv = ? WHERE id = 1 AND ciphertext = ? AND iv = ?",
        sealed.ciphertext,
        sealed.iv,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 0) return this.customCredential()
    }

    return { baseUrl: row.base_url, model: row.model, apiKey: plaintext }
  }

  private customRow(): CustomProviderRow[] {
    return CustomProviderRow.array().parse(this.deps.sql`SELECT * FROM custom_provider`)
  }

  removeApiKey(input: RemoveApiKeyInput): void {
    const { provider } = input

    this.deps.storage.transactionSync(() => {
      this.deps.sql`DELETE FROM api_keys WHERE provider = ${provider}`

      for (const engine of ENGINES) {
        if (engine.keyProvider === provider) {
          this.deps.sql`DELETE FROM model_lists WHERE engine_id = ${engine.id}`
        }
      }
    })
  }

  listApiKeys(): ApiKeySummary[] {
    const summaries: ApiKeySummary[] = []

    for (const row of this.deps.sql<{ provider: string; last4: string; added_at: number }>`
      SELECT provider, last4, added_at FROM api_keys ORDER BY provider`) {
      const summary = ApiKeySummary.safeParse({
        provider: row.provider,
        last4: row.last4,
        addedAt: row.added_at,
      })

      // A row naming a provider this build does not know is not offered, and stays unreadable.
      if (summary.success) summaries.push(summary.data)
    }

    return summaries
  }

  /** The plaintext key, for this user's own BotAgents over DO RPC only; never a browser callable. */
  async getApiKey(provider: ApiKeyProvider): Promise<string | null> {
    const [row] = ApiKeyRow.array().parse(
      this.deps.sql`SELECT * FROM api_keys WHERE provider = ${provider}`,
    )

    if (!row) return null

    const context = `api_keys:${provider}`

    const { plaintext, keyIndex } = await openWithAny(
      await this.openingKeys(),
      { ciphertext: row.ciphertext, iv: row.iv },
      context,
    )

    // Sealed with the previous master key (a rotation is under way): seal it again with the new one.
    if (keyIndex > 0) {
      const sealed = await seal(await this.key(), plaintext, context)

      const updated = this.deps.storage.sql.exec(
        "UPDATE api_keys SET ciphertext = ?, iv = ? WHERE provider = ? AND ciphertext = ? AND iv = ?",
        sealed.ciphertext,
        sealed.iv,
        provider,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 0) return this.getApiKey(provider)
    }

    return plaintext
  }
}
