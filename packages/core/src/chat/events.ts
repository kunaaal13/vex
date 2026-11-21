import { z } from "zod"

import { AttachmentRefs } from "../attachments/schema"
import { LoggedEngineEvent } from "../engines/events"
import { EngineSwitchReason } from "../engines/status"
import { ClientId, Seq, ThreadId, TurnId } from "./ids"
import { MessageOrigin } from "./provenance"
import { MessageSpeaker } from "./second-opinion-schema"

export const MAX_MESSAGE_LENGTH = 32_000

/** The user's message that starts a turn. Text may be empty when files are attached. */
export const UserMessageEvent = z.object({
  type: z.literal("user_msg"),
  text: z.string().max(MAX_MESSAGE_LENGTH),
  clientId: ClientId,
  /** References only; the bytes live in R2. */
  attachments: AttachmentRefs.optional(),
  /** Set when someone else said it in the user's place: a second opinion's guest or conclusions. */
  speaker: MessageSpeaker.optional(),
  /** Who put it in the user's slot, for the permission gate. Absent on events logged before. */
  origin: MessageOrigin.optional(),
})

/**
 * How a user (or the clock) settled an approval card. `always` also saves an allow rule; `turn`
 * allows this call and every later one of the same kind until the turn ends, saving nothing.
 */
export const CardDecision = z.enum(["allow", "deny", "always", "turn", "expired"])

export type CardDecision = z.infer<typeof CardDecision>

/** The most a denial's reason may hold, after trimming. */
export const MAX_DENY_REASON_LENGTH = 500

/**
 * Why the user denied a card, in their own words: trimmed, at most `MAX_DENY_REASON_LENGTH`
 * characters; blank means no reason.
 */
export const DenyReason = z
  .string()
  .trim()
  .max(MAX_DENY_REASON_LENGTH)
  .transform((reason) => reason || undefined)

/** The most a question card's answer may hold. */
export const MAX_REPLY_LENGTH = 2000

/**
 * The answer to an `approval` card. `reason`: the user's words on a denial, when they typed any.
 * `reply`: the answer to a question card (`ask_user`), a choice's label or the user's own words.
 */
export const AnswerEvent = z.object({
  type: z.literal("answer"),
  cardId: z.string(),
  decision: CardDecision,
  reason: z.string().max(MAX_DENY_REASON_LENGTH).optional(),
  reply: z.string().max(MAX_REPLY_LENGTH).optional(),
})

/** The most a side chat's brought-back note may hold. */
export const MAX_NOTE_LENGTH = 1200

/**
 * A quiet note in a chat that is not anyone's message: what a side chat found, folded back by
 * "Bring back". The bot reads it on its next turn; the chat shows it as a line.
 */
export const NoteEvent = z.object({
  type: z.literal("note"),
  text: z.string().min(1).max(MAX_NOTE_LENGTH),
  /** The side chat it came from. */
  from: z.object({ threadId: ThreadId, title: z.string().max(200) }),
})

export type NoteEvent = z.infer<typeof NoteEvent>

/** An engine as a switch names it: its id, the model and its label at the time. */
export const SwitchedEngine = z.object({
  engineId: z.string(),
  model: z.string(),
  label: z.string(),
})

export type SwitchedEngine = z.infer<typeof SwitchedEngine>

/**
 * The turn moved from one engine (or model) to the next of the bot's fallbacks, and why. Logged
 * before the new engine's first event; the chat shows it as a quiet divider.
 */
export const EngineSwitchEvent = z.object({
  type: z.literal("engine_switch"),
  from: SwitchedEngine,
  to: SwitchedEngine,
  reason: EngineSwitchReason,
})

export type EngineSwitchEvent = z.infer<typeof EngineSwitchEvent>

/** Everything a bot's append-only log can hold. Projections are derived from these. */
export const LogEvent = z.discriminatedUnion("type", [
  UserMessageEvent,
  AnswerEvent,
  NoteEvent,
  EngineSwitchEvent,
  ...LoggedEngineEvent.options,
])

export type LogEvent = z.infer<typeof LogEvent>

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
