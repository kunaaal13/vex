import { z } from "zod"

/**
 * Providers a user can bring their own key for. `codex-auth` is `~/.codex/auth.json` after
 * `codex login` (ChatGPT plan), not an API key. The stored provider is the id an engine names as
 * its `keyProvider`, so a key can never be read for a provider nobody declares: `ApiKeyRow` parses
 * this enum, and an unknown id is refused rather than defaulted.
 */
export const ApiKeyProvider = z.enum([
  "anthropic",
  "openai",
  "openrouter",
  "google",
  "groq",
  "xai",
  "deepseek",
  "moonshot",
  "together",
  "fireworks",
  "mistral",
  "cerebras",
  "ollama",
  "lmstudio",
  "baseten",
  "meta",
  "nvidia",
  "vercel-gateway",
  "cloudflare-gateway",
  "kimi-code",
  "morph",
  "ollama-cloud",
  "opencode-go",
  "opencode-zen",
  "zai",
  "typesafe",
  "codex-auth",
  "claude-auth",
])

export type ApiKeyProvider = z.infer<typeof ApiKeyProvider>

/** The providers whose key is sent to an HTTP API, so each one has a pinned preset. */
export const PresetProvider = ApiKeyProvider.exclude([
  "typesafe",
  "codex-auth",
  "claude-auth",
  "cloudflare-gateway",
])

export type PresetProvider = z.infer<typeof PresetProvider>

const KeyValue = z.string().trim().min(8).max(20_000)

/** One account, gateway and model stored with the Cloudflare API token. */
export const CloudflareGatewayCredential = z.object({
  accountId: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{32}$/i, "Enter a Cloudflare account ID"),
  gatewayId: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{0,62}$/i, "Enter a Cloudflare gateway ID"),
  model: z.string().trim().min(1).max(200),
  key: KeyValue,
})

/** The supported save inputs: a standalone key or Cloudflare’s account-specific connection. */
export const SetApiKeyInput = z.discriminatedUnion("provider", [
  z.object({ provider: ApiKeyProvider.exclude(["cloudflare-gateway"]), key: KeyValue }),
  CloudflareGatewayCredential.extend({ provider: z.literal("cloudflare-gateway") }),
])

/** Builds the fixed Cloudflare REST API URL for the validated account. */
export function cloudflareGatewayBaseUrl(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`
}

export type SetApiKeyInput = z.infer<typeof SetApiKeyInput>

export const RemoveApiKeyInput = z.object({ provider: ApiKeyProvider })

export type RemoveApiKeyInput = z.infer<typeof RemoveApiKeyInput>

/** What the browser may know about a stored key: never the key itself. */
export const ApiKeySummary = z.object({
  provider: ApiKeyProvider,
  last4: z.string(),
  addedAt: z.int(),
})

export type ApiKeySummary = z.infer<typeof ApiKeySummary>
