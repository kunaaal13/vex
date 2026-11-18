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
  "kimi-code",
  "morph",
  "ollama-cloud",
  "opencode-go",
  "zai",
  "typesafe",
  "codex-auth",
  "claude-auth",
])

export type ApiKeyProvider = z.infer<typeof ApiKeyProvider>

/** The providers whose key is sent to an HTTP API, so each one has a pinned preset. */
export const PresetProvider = ApiKeyProvider.exclude(["typesafe", "codex-auth", "claude-auth"])

export type PresetProvider = z.infer<typeof PresetProvider>

export const SetApiKeyInput = z.object({
  provider: ApiKeyProvider,
  key: z.string().trim().min(8).max(20_000),
})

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
