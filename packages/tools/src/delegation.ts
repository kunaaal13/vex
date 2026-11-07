/**
 * Watching work one bot hands another (`message_bot`, room turns): a delegated turn that goes
 * quiet is stopped and tried once more, then given up on with a clear message. Pure.
 */

/** A delegated turn with no activity for this long (and no card waiting on the user) is stuck. */
export const DELEGATION_SILENCE_MS = 10 * 60_000

/** How often a running delegated turn is checked. */
export const DELEGATION_CHECK_MS = 60_000

/** Whether a delegated turn has gone quiet: no event for the silence window, nothing waiting. */
export function isStuck(turn: { lastActivity: number; waitingOnUser: boolean }, now: number) {
  return !turn.waitingOnUser && now - turn.lastActivity >= DELEGATION_SILENCE_MS
}

/** The second attempt's text: the same request, saying the first went quiet. */
export function retryText(text: string): string {
  return `[Your first attempt at this went quiet for 10 minutes and was stopped. Try again, more directly.]\n\n${text}`
}

/** The reply a delegation that went quiet twice ends with, in the stuck bot's own words. */
export const GAVE_UP_TEXT =
  "I went quiet twice on this and was stopped. Ask me directly in my own chat."
