import { BrowserProfile } from "@vex/core/browser/browser-profile"
import { CLI_CREDENTIAL_PROVIDERS } from "@vex/core/engines/acp-profiles"
import { ENGINES, type EngineProfile } from "@vex/core/engines/catalog"
import { CUSTOM_ENGINE_ID } from "@vex/core/engines/catalog"
import type { CustomProviderInput, CustomProviderSummary } from "@vex/core/engines/custom-provider"
import { hasKey, isNonEmptyString } from "@vex/core/utils/guards"
import { sha256Text } from "@vex/core/utils/hash"
import type { RemoveApiKeyInput, SetApiKeyInput } from "@vex/core/vault/key-schema"
import {
  ApiKeyProvider,
  ApiKeySummary,
  CloudflareGatewayCredential,
} from "@vex/core/vault/key-schema"
import { GrantTokens } from "@vex/server/connectors/mcp/fixed-grants"
import { ApiKeyRow, CustomProviderRow } from "@vex/server/database/user-hub"
import { openWithAny, type Sealed, seal } from "@vex/server/vault/sealing"
import { deriveUserKey } from "@vex/server/vault/user-key"
import type { Agent } from "agents"
import { z } from "zod"

import type { DeviceLoginAttempt } from "../sandbox/login"

/** Sealed-context prefix for the custom endpoint, so its row opens nowhere else. */
const CUSTOM_CONTEXT = "custom_provider"
const CODEX_LOGIN_PROVIDER = "codex-auth"

interface CodexLoginFence {
  revision: number
  accepted_attempt: string | null
}

/** Result of checking or durably accepting one hosted device sign-in. */
export type DeviceLoginAcceptance = "pending" | "done" | "superseded"

type RowId = string | number

interface CredentialRows {
  table: string
  identifier: string
  present?: string
  validate?(plaintext: string, id: RowId): void
}

interface OpenedStoredKey {
  plaintext: string
  sealed: Sealed
}

const accountCredentials = {
  apiKeys: {
    table: "api_keys",
    identifier: "provider",
    validate(plaintext, id) {
      const provider = ApiKeyProvider.parse(id)

      if (provider === "cloudflare-gateway")
        CloudflareGatewayCredential.parse(JSON.parse(plaintext))
    },
  },
  browserProfiles: {
    table: "browser_sites",
    identifier: "site",
    validate: (plaintext) => BrowserProfile.parse(JSON.parse(plaintext)),
  },
  customProvider: {
    table: "custom_provider",
    identifier: "id",
  },
  nativeMcpGrants: {
    table: "mcp_grants",
    identifier: "server_id",
    present: "ciphertext IS NOT NULL OR iv IS NOT NULL OR expires_at IS NOT NULL",
    validate: (plaintext) => GrantTokens.parse(JSON.parse(plaintext)),
  },
} satisfies Record<string, CredentialRows>

const SealedRow = z.object({ ciphertext: z.instanceof(ArrayBuffer), iv: z.instanceof(ArrayBuffer) })

/** Counts only, suitable for an account owner or operational logs. */
export interface CredentialRotationCounts {
  current: number
  resealed: number
  unverified: number
}

/** A point-in-time account storage check. Bot secrets have their own owners. */
export interface CredentialRotationReport {
  scope: "user-hub"
  previousKeyConfigured: boolean
  families: Record<keyof typeof accountCredentials | "mcpOAuthTokens", CredentialRotationCounts>
}

/** Capabilities used by the credentials workflows. */
export interface HubCredentialsDependencies {
  name: string
  sql: Agent<Env>["sql"]
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">
  env: Pick<Env, "MASTER_KEY"> & { MASTER_KEY_PREVIOUS?: string }
  verifyMcpTokens(keys: readonly CryptoKey[]): Promise<CredentialRotationCounts>
  refreshModels(engine: EngineProfile): void
  /** Proves a key against its preset's own path; null when it works or cannot be checked. */
  checkKey(provider: ApiKeyProvider, key: string): Promise<string | null>
}

/** Owns this user's credentials workflows and their local state. */
export class HubCredentials {
  private userKey: Promise<CryptoKey> | undefined
  private rotation: Promise<CredentialRotationReport> | undefined
  private customProviderIntent = 0
  private readonly apiKeyIntents = new Map<ApiKeyProvider, symbol>()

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

  /** Smooths startup during a rotation and records unresolved credentials without their identities. */
  async resealOld(): Promise<void> {
    if (!this.previousMasterKey()) return

    try {
      const report = await this.verifyRotation()
      const unresolved = Object.values(report.families).some((family) => family.unverified > 0)

      if (unresolved) console.warn("vault.rotation.unverified", report)
    } catch {
      console.warn("vault.rotation.unavailable")
    }
  }

  /** Opens each account credential and advances old seals. A retry verifies any concurrent change. */
  verifyRotation(): Promise<CredentialRotationReport> {
    return (this.rotation ??= this.checkRotation().finally(() => {
      this.rotation = undefined
    }))
  }

  private async checkRotation(): Promise<CredentialRotationReport> {
    const previousKeyConfigured = this.previousMasterKey() !== null
    const keys = await this.openingKeys()
    const apiKeys = await this.checkCredentialRows(accountCredentials.apiKeys, keys)
    const browserProfiles = await this.checkCredentialRows(accountCredentials.browserProfiles, keys)
    const customProvider = await this.checkCredentialRows(accountCredentials.customProvider, keys)
    const nativeMcpGrants = await this.checkCredentialRows(accountCredentials.nativeMcpGrants, keys)
    const mcpOAuthTokens = await this.deps.verifyMcpTokens(keys)

    return {
      scope: "user-hub",
      previousKeyConfigured,
      families: { apiKeys, browserProfiles, customProvider, nativeMcpGrants, mcpOAuthTokens },
    }
  }

  private async checkCredentialRows(family: CredentialRows, keys: Array<CryptoKey>) {
    const counts: CredentialRotationCounts = { current: 0, resealed: 0, unverified: 0 }
    const { sql } = this.deps.storage
    const { table, identifier } = family
    const present = family.present ?? "1"
    const rows = sql
      .exec<{ id: RowId }>(`SELECT ${identifier} AS id FROM ${table} WHERE ${present}`)
      .toArray()

    for (const { id } of rows) {
      try {
        const row = sql.exec(`SELECT ciphertext, iv FROM ${table} WHERE ${identifier} = ?`, id)
        const original = SealedRow.parse(row.toArray()[0])
        const context = table === CUSTOM_CONTEXT ? CUSTOM_CONTEXT : `${table}:${id}`
        const { plaintext, keyIndex } = await openWithAny(keys, original, context)

        family.validate?.(plaintext, id)

        if (keyIndex === 0) {
          counts.current++
          continue
        }

        const next = await seal(await this.key(), plaintext, context)
        const result = this.replaceSeal(family, id, original, next)

        if (result) counts.resealed++
        else counts.unverified++
      } catch {
        counts.unverified++
      }
    }

    return counts
  }

  private replaceSeal(family: CredentialRows, id: RowId, original: Sealed, next: Sealed) {
    const { table, identifier } = family
    const result = this.deps.storage.sql.exec(
      `UPDATE ${table} SET ciphertext = ?, iv = ? WHERE ${identifier} = ? AND ciphertext = ? AND iv = ?`,
      next.ciphertext,
      next.iv,
      id,
      original.ciphertext,
      original.iv,
    )

    return result.rowsWritten === 1
  }

  async setApiKey(input: SetApiKeyInput): Promise<ApiKeySummary> {
    const { provider, key } = input
    const intent = this.markApiKeyIntent(provider)
    const assertCurrent = () => {
      if (intent && this.apiKeyIntents.get(provider) !== intent) {
        throw new Error("A newer API key change superseded this save.")
      }
    }
    const gateway =
      input.provider === "cloudflare-gateway" ? CloudflareGatewayCredential.parse(input) : null
    const refused = gateway ? null : await this.deps.checkKey(provider, key)

    assertCurrent()

    // A provider that answers and refuses the key means the key is wrong: say so instead of
    // storing something the first turn will fail on. An unreachable provider is stored as it is.
    if (refused) throw new Error(refused)

    const { summary, sealed } = await this.prepareApiKey(
      provider,
      gateway ? JSON.stringify(gateway) : key,
      key.slice(-4),
    )

    assertCurrent()
    const engines = this.deps.storage.transactionSync(() => {
      this.writeSealedKey(summary, sealed)

      return this.resetSavedKeyState(provider)
    })

    this.refreshCliModels(engines)

    return summary
  }

  /** Orders explicit changes to one standard provider during this hub's lifetime. */
  private markApiKeyIntent(provider: ApiKeyProvider): symbol | undefined {
    if (provider === CODEX_LOGIN_PROVIDER || provider === "claude-auth") return undefined

    const intent = Symbol()

    this.apiKeyIntents.set(provider, intent)

    return intent
  }

  private resetSavedKeyState(provider: ApiKeyProvider): EngineProfile[] {
    // A fallback key affects CLI model discovery, but does not replace the hosted sign-in.
    const direct = this.invalidateKeyModels(provider).filter(
      (engine) => engine.keyProvider === provider,
    )

    for (const { id } of direct) {
      this.clearSigninFailure(id)
    }

    return direct
  }

  private clearSigninFailure(engineId: string): void {
    this.deps.sql`DELETE FROM engine_failures WHERE engine_id = ${engineId} AND reason = 'signin'`
  }

  private refreshCliModels(direct: EngineProfile[]): void {
    for (const engine of direct) {
      if (engine.kind === "cli") this.deps.refreshModels(engine)
    }
  }

  private invalidateKeyModels(provider: ApiKeyProvider): EngineProfile[] {
    const cliProviders = Object.entries(CLI_CREDENTIAL_PROVIDERS)
    const affected = ENGINES.filter(
      (engine) =>
        engine.keyProvider === provider ||
        cliProviders.some(
          ([id, credentials]) => id === engine.id && credentials.fallback === provider,
        ),
    )

    for (const { id } of affected) {
      this.deps.sql`DELETE FROM model_lists WHERE engine_id = ${id}`
    }

    return affected
  }

  /** Fences an in-flight sign-in against credential replacement or removal. */
  codexLoginRevision(): number {
    return this.codexLoginFence().revision
  }

  /** Replays a saved attempt or commits the sealed login and its receipt in one transaction. */
  async acceptCodexLogin(
    attempt: DeviceLoginAttempt,
    loginFile: string | null,
  ): Promise<DeviceLoginAcceptance> {
    const before = this.codexLoginStatus(attempt)

    if (before !== "pending" || loginFile === null) return before

    const sealed = await seal(await this.key(), loginFile, `api_keys:${CODEX_LOGIN_PROVIDER}`)
    const summary: ApiKeySummary = {
      provider: CODEX_LOGIN_PROVIDER,
      last4: loginFile.slice(-4),
      addedAt: Date.now(),
    }
    let engines: EngineProfile[] = []
    const status = this.deps.storage.transactionSync<DeviceLoginAcceptance>(() => {
      const current = this.codexLoginStatus(attempt)

      if (current !== "pending") return current

      this.writeSealedKey(summary, sealed, attempt.id)
      engines = this.resetSavedKeyState(CODEX_LOGIN_PROVIDER)

      return "done"
    })

    this.refreshCliModels(engines)

    return status
  }

  private codexLoginStatus(attempt: DeviceLoginAttempt): DeviceLoginAcceptance {
    const fence = this.codexLoginFence()

    if (fence.accepted_attempt === attempt.id) return "done"

    if (fence.revision !== attempt.revision || attempt.expiresAt <= Date.now()) return "superseded"

    return "pending"
  }

  private codexLoginFence(): CodexLoginFence {
    const [fence] = this.deps.sql<CodexLoginFence>`
      SELECT revision, accepted_attempt FROM codex_login_fence WHERE id = 1`

    if (!fence) throw new Error("Could not verify sign-in state")

    return fence
  }

  private advanceCodexLoginFence(acceptedAttempt: string | null): void {
    this.deps.sql`
      UPDATE codex_login_fence
      SET revision = revision + 1, accepted_attempt = ${acceptedAttempt} WHERE id = 1`
  }

  /**
   * A CLI rewrote its own login (it rotates its refresh token): store the new one in place of the
   * old, nothing else. DO RPC from the Sandbox after every CLI process.
   */
  async resealLogin(input: SetApiKeyInput, previousHash: string): Promise<boolean> {
    const { provider, key } = input
    const context = `api_keys:${provider}`

    for (let retry = 0; retry < 2; retry += 1) {
      const [row] = ApiKeyRow.array().parse(
        this.deps.sql`SELECT * FROM api_keys WHERE provider = ${provider}`,
      )

      if (!row) return false

      const { plaintext } = await openWithAny(
        await this.openingKeys(),
        { ciphertext: row.ciphertext, iv: row.iv },
        context,
      )

      if (plaintext.trim() === key.trim()) {
        // Replay a lost acknowledgement only while the exact opened row is still current.
        const current = this.deps.storage.sql
          .exec(
            `SELECT 1 FROM api_keys WHERE provider = ? AND ciphertext = ? AND iv = ?`,
            provider,
            row.ciphertext,
            row.iv,
          )
          .toArray()

        if (current.length > 0) return true

        continue
      }

      const currentHash = await sha256Text(plaintext.trim())

      if (currentHash !== previousHash) return false

      const next = await seal(await this.key(), key, context)

      // Master-key rotation can change the seal without changing the credential.
      const updated = this.deps.storage.sql.exec(
        `UPDATE api_keys SET ciphertext = ?, iv = ?, last4 = ?
         WHERE provider = ? AND ciphertext = ? AND iv = ?`,
        next.ciphertext,
        next.iv,
        key.slice(-4),
        provider,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 1) return true
    }

    throw new Error("Could not confirm the saved sign-in. Try again.")
  }

  async storeKey(
    provider: ApiKeyProvider,
    key: string,
    last4 = key.slice(-4),
  ): Promise<ApiKeySummary> {
    const { summary, sealed } = await this.prepareApiKey(provider, key, last4)

    this.deps.storage.transactionSync(() => this.writeSealedKey(summary, sealed))

    return summary
  }

  private async prepareApiKey(
    provider: ApiKeyProvider,
    key: string,
    last4: string,
  ): Promise<{ summary: ApiKeySummary; sealed: Sealed }> {
    const sealed = await seal(await this.key(), key, `api_keys:${provider}`)
    const summary: ApiKeySummary = { provider, last4, addedAt: Date.now() }

    return { summary, sealed }
  }

  private writeSealedKey(
    summary: ApiKeySummary,
    sealed: Sealed,
    acceptedAttempt: string | null = null,
  ): void {
    this.deps.storage.sql.exec(
      `INSERT INTO api_keys (provider, ciphertext, iv, last4, added_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (provider) DO UPDATE SET
          ciphertext = excluded.ciphertext, iv = excluded.iv, last4 = excluded.last4, added_at = excluded.added_at`,
      summary.provider,
      sealed.ciphertext,
      sealed.iv,
      summary.last4,
      summary.addedAt,
    )

    if (summary.provider === CODEX_LOGIN_PROVIDER) this.advanceCodexLoginFence(acceptedAttempt)
  }

  /** Stores the user's own endpoint: its URL, its model and its key, sealed together. */
  async setCustomProvider(input: CustomProviderInput): Promise<CustomProviderSummary> {
    const intent = ++this.customProviderIntent
    const sealed = await seal(await this.key(), input.key, CUSTOM_CONTEXT)
    const summary: CustomProviderSummary = {
      baseUrl: input.baseUrl,
      model: input.model,
      last4: input.key.slice(-4),
      addedAt: Date.now(),
    }

    this.deps.storage.transactionSync(() => {
      if (intent !== this.customProviderIntent) {
        throw new Error("A newer custom provider change superseded this save.")
      }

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
      this.clearSigninFailure(CUSTOM_ENGINE_ID)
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
    this.customProviderIntent++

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

    const opened = await this.openStoredKey(
      accountCredentials.customProvider,
      1,
      row,
      CUSTOM_CONTEXT,
    )

    if (!opened) return null

    const current = this.deps.storage.sql
      .exec(
        `SELECT 1 FROM custom_provider
         WHERE id = 1 AND base_url = ? AND model = ? AND ciphertext = ? AND iv = ?`,
        row.base_url,
        row.model,
        opened.sealed.ciphertext,
        opened.sealed.iv,
      )
      .toArray()

    return current.length > 0
      ? { baseUrl: row.base_url, model: row.model, apiKey: opened.plaintext }
      : null
  }

  private customRow(): CustomProviderRow[] {
    return CustomProviderRow.array().parse(this.deps.sql`SELECT * FROM custom_provider`)
  }

  removeApiKey(input: RemoveApiKeyInput): void {
    const { provider } = input

    this.markApiKeyIntent(provider)
    this.deps.storage.transactionSync(() => {
      this.deps.sql`DELETE FROM api_keys WHERE provider = ${provider}`

      if (provider === CODEX_LOGIN_PROVIDER) this.advanceCodexLoginFence(null)

      this.invalidateKeyModels(provider)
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

    const opened = await this.openStoredKey(
      accountCredentials.apiKeys,
      provider,
      row,
      `api_keys:${provider}`,
    )

    if (!opened) return null

    const current = this.deps.storage.sql
      .exec(
        "SELECT 1 FROM api_keys WHERE provider = ? AND ciphertext = ? AND iv = ?",
        provider,
        opened.sealed.ciphertext,
        opened.sealed.iv,
      )
      .toArray()

    return current.length > 0 ? opened.plaintext : null
  }

  /** Keeps the opened seal, or the newly committed one when advancing an old key. */
  private async openStoredKey(
    family: CredentialRows,
    id: RowId,
    original: Sealed,
    context: string,
  ): Promise<OpenedStoredKey | null> {
    const { plaintext, keyIndex } = await openWithAny(await this.openingKeys(), original, context)

    if (keyIndex === 0) return { plaintext, sealed: original }

    const sealed = await seal(await this.key(), plaintext, context)
    const updated = this.replaceSeal(family, id, original, sealed)

    return updated ? { plaintext, sealed } : null
  }
}
