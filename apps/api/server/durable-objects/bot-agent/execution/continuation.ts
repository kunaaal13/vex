import {
  CONTINUE_PROMPT,
  nextContinuation,
  stallReason,
  type TurnEnding,
} from "@vex/core/chat/stall"
import { PlanEvent } from "@vex/core/engines/events"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { REACT } from "@vex/core/tools/reply-tools"
import { openPendingConsents } from "@vex/server/chat/consent-store"
import { clientIdOfTurn, turnOfClientId } from "@vex/server/chat/history-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { startUserTurn } from "../conversation/events"
import type { BotHost } from "../host"

/** Foreground chat turns that stopped before the work was done get carried on by themselves. */

/**
 * What a finished turn left behind: its last words, whether a call came after, its plan, and
 * whether the user declined a card or let a question go unanswered.
 */
function turnEnding(host: BotHost, turnId: number): TurnEnding {
  const [last] = host.sql<{ text: string; last_seq: number }>`
    SELECT text, last_seq FROM messages
    WHERE turn_id = ${turnId} AND role = 'assistant' AND TRIM(text) != ''
    ORDER BY first_seq DESC LIMIT 1`

  const [facts] = host.sql<{
    tool_after: number
    reacted: number
    declined: number
    unanswered: number
    plan: string | null
  }>`
    SELECT
      EXISTS (SELECT 1 FROM events WHERE turn_id = ${turnId} AND type = 'tool_start'
        AND seq > ${last?.last_seq ?? 0}) AS tool_after,
      COALESCE((SELECT json_extract(payload, '$.name') = ${REACT.name} FROM events
        WHERE turn_id = ${turnId} AND type = 'tool_start' ORDER BY seq DESC LIMIT 1), 0) AS reacted,
      EXISTS (SELECT 1 FROM events WHERE turn_id = ${turnId} AND type = 'answer'
        AND json_extract(payload, '$.decision') = 'deny') AS declined,
      EXISTS (SELECT 1 FROM events a JOIN events q ON q.turn_id = a.turn_id AND q.type = 'approval'
          AND json_extract(q.payload, '$.cardId') = json_extract(a.payload, '$.cardId')
        WHERE a.turn_id = ${turnId} AND a.type = 'answer'
          AND json_extract(a.payload, '$.decision') = 'expired'
          AND json_extract(q.payload, '$.action') = ${ASK_USER.name}) AS unanswered,
      (SELECT payload FROM events WHERE turn_id = ${turnId} AND type = 'plan'
        ORDER BY seq DESC LIMIT 1) AS plan`

  const plan = facts?.plan ? PlanEvent.safeParse(JSON.parse(facts.plan)).data : undefined

  return {
    reply: last?.text ?? "",
    toolAfterReply: facts?.tool_after === 1,
    plan: plan?.entries ?? null,
    userDeclined: facts?.declined === 1,
    endedOnReaction: facts?.reacted === 1,
    questionUnanswered: facts?.unanswered === 1,
  }
}

/**
 * After the user's own chat turn: when it stalled (`stallReason`) and the user has not moved on
 * (no newer turn, nothing queued, not stopped or failed), sends `CONTINUE_PROMPT` as a new turn,
 * at most `MAX_CONTINUATIONS` times per request. True when a continuation ran, so the stalled
 * turn sends no notice of its own; the continuation's does.
 */
export async function continueStalled(
  host: BotHost,
  threadId: number,
  turnId: number,
): Promise<boolean> {
  // Stop and failed turns hold the queue; a queued message already started the next turn.
  if (
    host.state.pendingClosures.has(threadId) ||
    host.state.pausedQueues.has(threadId) ||
    openTurnOf(host.storage, threadId)
  )
    return false

  // Awaiting conversational confirmation from the user: never auto-continue past their ask.
  if (openPendingConsents(host.storage, threadId).length > 0) return false

  const [latest] = host.sql<{ id: number | null }>`
    SELECT MAX(id) AS id FROM turns WHERE thread_id = ${threadId}`

  if (latest?.id !== turnId) return false

  const next = nextContinuation(turnId, clientIdOfTurn(host.storage, turnId))

  if (!next || turnOfClientId(host.storage, next.clientId) !== null) return false

  if (!stallReason(turnEnding(host, turnId))) return false

  await host.runTurn(
    threadId,
    startUserTurn(host, threadId, CONTINUE_PROMPT, next.clientId, "synthetic"),
  )

  return true
}
