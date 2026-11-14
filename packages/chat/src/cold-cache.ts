/**
 * Asking before a costly cold start: a long chat left idle has lost the provider's prompt cache,
 * so its next message re-reads the whole context at full price (API tokens or plan quota). The
 * composer asks first whether to resume, compact or start fresh. Pure.
 */

/** Context size, in tokens, from which a cold resume is worth asking about. */
export const COLD_CONTEXT_TOKENS = 100_000

/** Idle time after the last turn ended past which the cache is taken as gone (70 minutes). */
export const COLD_IDLE_MS = 70 * 60 * 1000

/** What the composer knows about the chat when the user sends. */
export interface ResumeFacts {
  /** Tokens the chat's last request carried, or null before any turn reported it. */
  contextTokens: number | null
  /** When the latest turn ended, or null while it runs or before the first one. */
  lastTurnEndedAt: number | null
  now: number
}

/**
 * Whether to ask before sending: the context is at least `COLD_CONTEXT_TOKENS` and the latest
 * turn ended at least `COLD_IDLE_MS` ago. A running turn never asks (the message queues behind it).
 */
export function asksBeforeResuming(facts: ResumeFacts): boolean {
  const { contextTokens, lastTurnEndedAt, now } = facts

  if (contextTokens === null || lastTurnEndedAt === null) return false

  if (contextTokens < COLD_CONTEXT_TOKENS) return false

  return now - lastTurnEndedAt >= COLD_IDLE_MS
}
