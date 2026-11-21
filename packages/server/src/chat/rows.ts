import { AttachmentRefs } from "@vex/core/attachments/schema"
import { type EventRecord, LogEvent } from "@vex/core/chat/events"
import type { ChatMessage } from "@vex/core/chat/messages"
import { MessageOrigin } from "@vex/core/chat/provenance"
import { MessageSpeaker } from "@vex/core/chat/second-opinion-schema"
import { EventRow, type MessageRow } from "@vex/server/database/bot-agent"
import type { z } from "zod"

/** BotAgent rows → the shapes the rest of the app speaks. Pure. */

/**
 * A stored JSON cell read through its schema, or null when the cell is not JSON or no longer
 * matches (a row written by an older or newer version). List reads skip or degrade on null.
 */
export function storedJson<T>(schema: z.ZodType<T>, cell: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(cell))

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** An `events` row → the record the browser and engines read. Throws on an unreadable payload. */
export function toEventRecord(row: EventRow): EventRecord {
  return {
    seq: row.seq,
    threadId: row.thread_id,
    turnId: row.turn_id,
    at: row.at,
    event: LogEvent.parse(JSON.parse(row.payload)),
  }
}

/**
 * `events` rows → their records in the order given, leaving out any row whose columns or payload
 * this version cannot read, so one bad row never hides a whole chat.
 */
export function eventRecordsOf(rows: readonly Record<string, SqlStorageValue>[]): EventRecord[] {
  return rows.flatMap((raw) => {
    const row = EventRow.safeParse(raw)

    if (!row.success) return []

    const event = storedJson(LogEvent, row.data.payload)

    if (!event) return []

    const { seq, thread_id: threadId, turn_id: turnId, at } = row.data

    return [{ seq, threadId, turnId, at, event }]
  })
}

/** A `messages` row → the chat bubble both sides render; unreadable optional cells are dropped. */
export function toChatMessage(row: MessageRow): ChatMessage {
  const message: ChatMessage = {
    threadId: row.thread_id,
    turnId: row.turn_id,
    role: row.role,
    text: row.text,
    status: row.status,
    firstSeq: row.first_seq,
    lastSeq: row.last_seq,
  }

  const attachments = row.attachments ? storedJson(AttachmentRefs, row.attachments) : null
  const speaker = row.speaker ? storedJson(MessageSpeaker, row.speaker) : null
  const origin = MessageOrigin.safeParse(row.origin)

  if (attachments) message.attachments = attachments

  if (speaker) message.speaker = speaker

  if (origin.success) message.origin = origin.data

  // Someone else said it, even if who no longer reads: never the person's own words.
  if (row.speaker && !speaker) message.origin = "synthetic"

  return message
}
