import { z } from "zod"

import { EngineEvent } from "./engine-event"
import { ClientId, Seq, ThreadId, TurnId } from "./ids"

export const MAX_MESSAGE_LENGTH = 32_000

/** The user's message that starts a turn. */
export const UserMessageEvent = z.object({
  type: z.literal("user_msg"),
  text: z.string().min(1).max(MAX_MESSAGE_LENGTH),
  clientId: ClientId,
})

/** How a user (or the clock) settled an approval card. `always` also saves an allow rule. */
export const CardDecision = z.enum(["allow", "deny", "always", "expired"])

export type CardDecision = z.infer<typeof CardDecision>

/** The answer to an `approval` card. */
export const AnswerEvent = z.object({
  type: z.literal("answer"),
  cardId: z.string(),
  decision: CardDecision,
})

/** Everything a bot's append-only log can hold. Projections are derived from these. */
export const LogEvent = z.discriminatedUnion("type", [
  UserMessageEvent,
  AnswerEvent,
  ...EngineEvent.options,
])

export type LogEvent = z.infer<typeof LogEvent>

export type LogEventType = LogEvent["type"]

/** One log entry as it leaves the BotAgent: position, thread, turn, time, then the event. */
export const EventRecord = z.object({
  seq: Seq,
  threadId: ThreadId,
  turnId: TurnId,
  at: z.int().nonnegative(),
  event: LogEvent,
})

export type EventRecord = z.infer<typeof EventRecord>
