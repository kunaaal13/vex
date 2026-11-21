import type { EventRecord, LogEvent } from "@vex/core/chat/events"
import { appendEvent } from "@vex/server/chat/event-store"
import type { CardRow } from "@vex/server/database/bot-agent"

import type { BotHost } from "../host"

type AnswerEvent = Extract<LogEvent, { type: "answer" }>
type CardAnswerHost = Pick<BotHost, "storage" | "state">

/** Save the answer before touching its in-memory waiter or socket. */
export function recordCardAnswer(
  host: CardAnswerHost,
  card: CardRow,
  event: AnswerEvent,
  announce: (record: EventRecord) => void,
): void {
  if (event.cardId !== card.id) throw new Error("The answer must match its card")

  const record = appendEvent(host.storage, {
    threadId: card.thread_id,
    turnId: card.turn_id,
    event,
    at: Date.now(),
  })

  completeCommittedCardAnswer(host, record, announce)
}

/** Releases the waiter even if live delivery fails. A reconnect can replay the answer. */
export function completeCommittedCardAnswer(
  host: Pick<BotHost, "state">,
  record: EventRecord,
  announce: (record: EventRecord) => void,
): void {
  const event = record.event

  if (event.type !== "answer") throw new Error("Expected a committed card answer")

  const turn = host.state.running.get(record.turnId)

  if (turn) {
    turn.lastActivity = record.at
    turn.lastEventType = "answer"
  }

  const waiter = host.state.waiting.get(event.cardId)

  host.state.waiting.delete(event.cardId)
  waiter?.(event.decision, event.reason, event.reply)

  try {
    announce(record)
  } catch {
    console.warn("Could not publish a committed card answer")
  }
}
