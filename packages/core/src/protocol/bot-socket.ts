import { z } from "zod"

import { BrowserScreen } from "../browser/schema"
import { EventRecord } from "../chat/events"
import { ThreadId } from "../chat/ids"
import { ThreadQueue } from "../chat/queue-schema"
import { ThreadSummary, PinnedMessage } from "../chat/schema"
import { SecondOpinionMessage } from "../chat/second-opinion-schema"
import { CliCommands } from "../engines/commands-schema"
import { UsageLimit } from "../engines/limit-schema"

/** Domain contracts exposed by the bot transport for existing callers. */

/** Messages on a browser ↔ BotAgent WebSocket. Inputs are callable arguments; server messages are broadcasts. */

export const SocketErrorCode = z.enum([
  "busy",
  "invalid_input",
  "not_found",
  "engine_failed",
  "conflict",
])

export type SocketErrorCode = z.infer<typeof SocketErrorCode>

export const EventsMessage = z.object({
  type: z.literal("events"),
  threadId: ThreadId,
  events: z.array(EventRecord),
})

export const SocketErrorMessage = z.object({
  type: z.literal("error"),
  code: SocketErrorCode,
  message: z.string(),
})

/** The chat list changed (new, renamed, archived, or a first message gave one a title). */
export const ThreadsMessage = z.object({
  type: z.literal("threads"),
  threads: z.array(ThreadSummary),
})

export const ScreenMessage = BrowserScreen.extend({ type: z.literal("screen") })

/** A chat's usage limit changed (null: lifted or dismissed). */
export const LimitMessage = z.object({
  type: z.literal("limit"),
  threadId: ThreadId,
  limit: UsageLimit.nullable(),
})

/** A thread's queue changed. */
export const QueueMessage = ThreadQueue.extend({ type: z.literal("queue"), threadId: ThreadId })

/** The bot's CLI commands changed. */
export const CommandsMessage = CliCommands.extend({ type: z.literal("commands") })

/** The bot's pinned messages changed; newest pin first. */
export const PinsMessage = z.object({ type: z.literal("pins"), pins: z.array(PinnedMessage) })

export const ServerMessage = z.discriminatedUnion("type", [
  EventsMessage,
  SocketErrorMessage,
  ThreadsMessage,
  ScreenMessage,
  QueueMessage,
  LimitMessage,
  CommandsMessage,
  PinsMessage,
  SecondOpinionMessage,
])

export type ServerMessage = z.infer<typeof ServerMessage>

/** An `events` frame whose records are read one at a time by `parseServerMessage`. */
const LooseEventsMessage = EventsMessage.extend({ events: z.array(z.unknown()) })

/** A server frame that parsed, and how many of its event records were dropped as unknown. */
export interface ParsedServerMessage {
  message: ServerMessage
  /** Event records of an `events` frame this build could not read, left out of `message`. */
  dropped: number
}

/**
 * Reads one server frame. An `events` frame keeps every record this build knows when another is
 * of a newer event type, so one unknown record cannot drop the batch; null for anything else
 * that does not parse.
 */
export function parseServerMessage(raw: unknown): ParsedServerMessage | null {
  const strict = ServerMessage.safeParse(raw)

  if (strict.success) return { message: strict.data, dropped: 0 }

  const loose = LooseEventsMessage.safeParse(raw)

  if (!loose.success) return null

  const events: EventRecord[] = []
  let dropped = 0

  for (const item of loose.data.events) {
    const record = EventRecord.safeParse(item)

    if (record.success) events.push(record.data)
    else dropped += 1
  }

  return { message: { type: "events", threadId: loose.data.threadId, events }, dropped }
}
