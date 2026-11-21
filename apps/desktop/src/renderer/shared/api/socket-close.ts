import { type FinalClose, finalCloseReason } from "@vex/core/utils/failure"
import { hasKey, isNumber, isString } from "@vex/core/utils/guards"

/** How a live socket closed: `lost` reconnects on its own, the rest need the person. */
export type SocketClose = "lost" | FinalClose

/**
 * A live socket's state: `open` streams, `lost` reconnects on its own, and `ended` and `disabled`
 * are final — only signing in again, or the account being turned back on, brings it back.
 */
export type ConnectionState = "open" | SocketClose

/**
 * Close codes a server sends for a socket that will not come back. The agents SDK treats these as
 * terminal and stops reconnecting, so the socket behind them is dead until the person acts.
 */
function closedForGood(event: Event): boolean {
  if (!hasKey(event, "code") || !isNumber(event.code)) return false

  return event.code === 1008 || (event.code >= 4000 && event.code <= 4999)
}

/**
 * How a close reads, for every Durable Object socket (bots, rooms). A terminal code carries the
 * reason it closed: a session that ended, or an account that is turned off. A terminal close with
 * neither reason is read as an ended session, since signing in again is the remedy that can still
 * work.
 */
export function closeKind(event: Event): SocketClose {
  if (!closedForGood(event)) return "lost"

  const reason = hasKey(event, "reason") && isString(event.reason) ? event.reason : ""

  return finalCloseReason(reason) ?? "ended"
}
