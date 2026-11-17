/**
 * Retrying a turn the vendor's edge blocked (`isEdgeBlocked` in `./user-errors`): up to three
 * continuation turns after 5, 15 and 45 s, each named by a client id that carries the turn it
 * continues and its attempt, so a repeated alarm never starts a second one. Pure.
 */

/** Waits before each automatic retry; the block usually clears within seconds. */
export const EDGE_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000]

/** The message each retry sends: the CLI dropped the failed request, so the bot picks up after it. */
export const EDGE_CONTINUE_PROMPT =
  "My last message was blocked by a temporary network error before your reply arrived. Carry on from where you left off."

const CLIENT_ID = /^edge:(\d+):(\d+)$/

/** The client id of retry `attempt` (1-based) for the turn `origin` first failed in. */
export function edgeRetryClientId(origin: number, attempt: number): string {
  return `edge:${origin}:${attempt}`
}

/** The next retry after a blocked turn, or null when the retries are used up. */
export function nextEdgeRetry(
  failedTurnId: number,
  failedClientId: string | null,
): { clientId: string; attempt: number; delayMs: number } | null {
  const match = failedClientId ? CLIENT_ID.exec(failedClientId) : null
  const origin = match ? Number(match[1]) : failedTurnId
  const attempt = match ? Number(match[2]) + 1 : 1
  const delayMs = EDGE_RETRY_DELAYS_MS[attempt - 1]

  if (delayMs === undefined) return null

  return { clientId: edgeRetryClientId(origin, attempt), attempt, delayMs }
}
