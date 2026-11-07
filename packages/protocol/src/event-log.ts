import { z } from "zod"

import { AttachmentRefs } from "./attachments"
import { EngineEvent } from "./engine-event"
import { ClientId, Seq, ThreadId, TurnId } from "./ids"

export const MAX_MESSAGE_LENGTH = 32_000

/** The user's message that starts a turn. Text may be empty when files are attached. */
export const UserMessageEvent = z.object({
  type: z.literal("user_msg"),
  text: z.string().max(MAX_MESSAGE_LENGTH),
  clientId: ClientId,
  /** References only; the bytes live in R2. */
  attachments: AttachmentRefs.optional(),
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
  /**
   * Set only on records sent to a browser: the tool call's `input` or `output` is a capped text
   * preview, and the BotAgent's `toolCall` callable returns the whole. Stored events never carry it.
   */
  clipped: z.literal(true).optional(),
})

export type EventRecord = z.infer<typeof EventRecord>
