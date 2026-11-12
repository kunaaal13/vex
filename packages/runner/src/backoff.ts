/** The first retry waits about this long; each failure doubles it. */
const RETRY_BASE_MS = 1000

/** Retries never wait longer than this. */
const RETRY_CAP_MS = 60_000

/**
 * Jittered exponential backoff: between half and all of `base · 2^attempt`, capped, so many
 * runners coming back after an outage do not reconnect in lockstep.
 */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** attempt)

  return Math.round(ceiling * (0.5 + random() * 0.5))
}
