import {
  EDGE_CONTINUE_PROMPT,
  EDGE_RETRY_DELAYS_MS,
  nextEdgeRetry,
} from "@vex/core/chat/edge-retry"
import { edgeBlockedError, type FailedEngine, userErrorText } from "@vex/core/chat/user-errors"
import { clientIdOfTurn, turnOfClientId } from "@vex/server/chat/history-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { append, startUserTurn } from "../conversation/events"
import type { BotHost } from "../host"

/** Turns the vendor's edge blocked: tell the user their sign-in is fine and carry on by itself. */

/** What the scheduled retry needs: the chat, the blocked turn and the retry's own client id. */
export interface EdgeRetryPayload {
  threadId: number
  turnId: number
  clientId: string
}

/**
 * A turn the vendor's edge blocked (an HTML 403 from Cloudflare): says so, with the sign-in
 * named fine, and schedules a continuation turn unless the retries are used up or it ran in the
 * background. `logError` is false when the CLI already ended the turn with the page as its reply.
 */
export async function edgeBlocked(
  host: BotHost,
  turn: { threadId: number; turnId: number; background: boolean },
  engine: FailedEngine,
  logError = true,
): Promise<void> {
  const { threadId, turnId } = turn
  const retry = turn.background ? null : nextEdgeRetry(turnId, clientIdOfTurn(host.storage, turnId))

  if (logError) {
    const failure = edgeBlockedError(
      engine,
      retry
        ? { inMs: retry.delayMs, attempt: retry.attempt, of: EDGE_RETRY_DELAYS_MS.length }
        : undefined,
    )

    append(host, threadId, turnId, { type: "error", message: userErrorText(failure) })
  }

  if (!retry) return

  const payload: EdgeRetryPayload = { threadId, turnId, clientId: retry.clientId }

  await host.schedule(retry.delayMs / 1000, "retryEdgeBlock", payload)
}

/**
 * Scheduled: sends the continuation, unless the user already moved on (a newer turn, one running
 * now) or this retry already ran.
 */
export function retryEdgeBlock(host: BotHost, payload: EdgeRetryPayload): void {
  const { threadId, turnId, clientId } = payload

  if (
    host.state.pendingClosures.has(threadId) ||
    openTurnOf(host.storage, threadId) ||
    turnOfClientId(host.storage, clientId) !== null
  )
    return

  const [latest] = host.sql<{ id: number | null }>`
    SELECT MAX(id) AS id FROM turns WHERE thread_id = ${threadId}`

  if (latest?.id !== turnId) return

  host.state.pausedQueues.delete(threadId)

  // Admitted now; the turn runs on after this alarm returns, so it holds up no other schedule.
  const next = startUserTurn(host, threadId, EDGE_CONTINUE_PROMPT, clientId, "synthetic")

  host.waitUntil(host.runTurn(threadId, next))
}
