import { z } from "zod"

/**
 * Providers a user can bring their own key for. `codex-auth` is `~/.codex/auth.json` after
 * `codex login` (ChatGPT plan), not an API key.
 */
export const ApiKeyProvider = z.enum([
  "anthropic",
  "openai",
  "openrouter",
  "google",
  "typesafe",
  "codex-auth",
  "claude-auth",
])

export type ApiKeyProvider = z.infer<typeof ApiKeyProvider>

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
