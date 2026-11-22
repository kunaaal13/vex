// The UserHub's MCP OAuth provider: the agents SDK's Durable Object provider, with the tokens it
// stores sealed with the user's key like every other secret.

import type { OAuthClientInformationContext, StoredOAuthTokens } from "@modelcontextprotocol/client"
import { isRemoteMcpUrl } from "@vex/core/connectors/mcp/schema"
import { isObject } from "@vex/core/utils/guards"
import { DurableObjectOAuthClientProvider } from "agents/mcp/do-oauth-client-provider"
import { z } from "zod"

import { openWithAny, type Sealed, seal } from "../../vault/sealing"

/** What the provider needs from its hub. */
export interface McpOAuthDeps {
  /** Keys that may open a sealed token, current first. */
  keys: () => Promise<CryptoKey[]>
  /** Manually entered tokens use a fixed client slot and never start OAuth. */
  bearerOnly?: boolean
}

/** Tokens as the SDK stores them, parsed back out of the seal. */
const StoredTokens = z.object({
  access_token: z.string(),
  id_token: z.string().optional(),
  token_type: z.string(),
  expires_in: z.number().optional(),
  scope: z.string().optional(),
  refresh_token: z.string().optional(),
  issuer: z.string().optional(),
})

/** Tokens sealed in DO storage. Older hubs stored them in the clear; `tokens()` seals those on read. */
interface SealedTokens extends Sealed {
  sealed: 1
}

function isSealedTokens(value: unknown): value is SealedTokens {
  return isObject(value) && value.sealed === 1
}

const StoredSeal = z.object({
  sealed: z.literal(1),
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(ArrayBuffer),
})

async function recheckMcpTokens(
  storage: Pick<DurableObjectStorage, "transaction">,
  key: string,
  context: string,
  keys: readonly CryptoKey[],
) {
  const [current] = keys

  if (!current) throw new Error("No key to seal MCP tokens with")

  return storage.transaction(async (transaction) => {
    const raw = await transaction.get(key)

    if (!raw) return null

    if (!isSealedTokens(raw)) {
      const tokens = StoredTokens.parse(raw)
      const next = await seal(current, JSON.stringify(tokens), context)

      await transaction.put(key, { sealed: 1, ...next })

      return { outcome: "resealed", tokens } as const
    }

    const { plaintext, keyIndex } = await openWithAny(keys, StoredSeal.parse(raw), context)
    const tokens = StoredTokens.parse(JSON.parse(plaintext))

    if (keyIndex === 0) return { outcome: "current", tokens } as const

    const next = await seal(current, plaintext, context)

    await transaction.put(key, { sealed: 1, ...next })

    return { outcome: "resealed", tokens } as const
  })
}

/** Verifies this hub's SDK tokens, sealing legacy cleartext and rotating old ciphertext in place. */
export async function verifyMcpTokenRotation(
  storage: Pick<DurableObjectStorage, "list" | "transaction">,
  clientName: string,
  keys: readonly CryptoKey[],
): Promise<{ current: number; resealed: number; unverified: number }> {
  const counts = { current: 0, resealed: 0, unverified: 0 }
  const prefix = `/${clientName}/`
  const options: DurableObjectListOptions = { prefix, limit: 32 }

  while (true) {
    const page = await storage.list(options)

    if (page.size === 0) return counts

    for (const key of page.keys()) {
      options.startAfter = key

      if (!key.endsWith("/token")) continue

      const serverId = /^([^/]+)\/.+\/token$/.exec(key.slice(prefix.length))?.[1]

      if (!serverId) {
        counts.unverified++
        continue
      }

      const context = `mcp_tokens:${serverId}`

      try {
        const result = await recheckMcpTokens(storage, key, context, keys)

        counts[result?.outcome ?? "unverified"]++
      } catch {
        counts.unverified++
      }
    }
  }
}

/** The MCP OAuth provider for one user's hub: the SDK's flow, tokens sealed under `mcp_tokens:<serverId>`. */
export class SealedMcpOAuthProvider extends DurableObjectOAuthClientProvider {
  private readonly deps: McpOAuthDeps

  constructor(
    storage: DurableObjectStorage,
    clientName: string,
    redirectUrl: string,
    deps: McpOAuthDeps,
  ) {
    super(storage, clientName, redirectUrl)
    this.deps = deps

    if (deps.bearerOnly) this.clientId = "vex-bearer"
  }

  override get clientMetadata() {
    if (this.deps.bearerOnly) throw new Error("The MCP server rejected its bearer token.")

    return super.clientMetadata
  }

  /** Prevents discovery from sending the browser to an unsafe sign-in page. */
  override async redirectToAuthorization(url: URL): Promise<void> {
    if (!isRemoteMcpUrl(url.href)) {
      throw new Error("The MCP sign-in URL must use HTTPS without a username or password.")
    }

    await super.redirectToAuthorization(url)
  }

  /** Reads the current slot without opening its credential. */
  hasStoredTokens(): boolean {
    return this.storage.kv.get(this.tokenKey(this.clientId)) !== undefined
  }

  override async tokens(
    context?: OAuthClientInformationContext,
  ): Promise<StoredOAuthTokens | undefined> {
    const stored: unknown = await super.tokens(context)

    if (!stored) return undefined

    if (!isSealedTokens(stored)) {
      // A token an older hub stored in the clear is sealed the first time it is read.
      const legacy = StoredTokens.parse(stored)

      await this.writeTokens(legacy)

      return legacy
    }

    const storageKey = this.tokenKey(this.clientId)
    const sealContext = this.tokenContext()
    const keys = await this.deps.keys()
    const { plaintext, keyIndex } = await openWithAny(keys, stored, sealContext)

    if (keyIndex > 0) {
      // A refresh or disconnect may have changed the token since the first read.
      const rotated = await recheckMcpTokens(this.storage, storageKey, sealContext, keys)

      return rotated?.tokens
    }

    return StoredTokens.parse(JSON.parse(plaintext))
  }

  override async saveTokens(
    tokens: StoredOAuthTokens,
    context?: OAuthClientInformationContext,
  ): Promise<void> {
    const next = StoredTokens.parse(tokens)

    // Some servers answer a refresh without a new refresh token: keep the one that still works.
    if (!next.refresh_token) {
      const previous = await this.tokens(context).catch(() => undefined)

      if (previous?.refresh_token) next.refresh_token = previous.refresh_token
    }

    await this.writeTokens(next)
    await this.storage.delete(this.discoveryStateKey())
  }

  /** The associated data a server's sealed tokens are bound to. */
  private tokenContext(): string {
    return `mcp_tokens:${this.serverId}`
  }

  private async writeTokens(tokens: z.infer<typeof StoredTokens>): Promise<void> {
    const [key] = await this.deps.keys()

    if (!key) throw new Error("No key to seal MCP tokens with")

    const sealed = await seal(key, JSON.stringify(tokens), this.tokenContext())
    const value: SealedTokens = { sealed: 1, ...sealed }

    await this.storage.put(this.tokenKey(this.clientId), value)
  }
}
