import type { ChatMessage } from "@vex/core/chat/messages"
import { AttachmentRefs } from "@vex/core/protocol/attachments"
import { type EventRecord, LogEvent } from "@vex/core/protocol/event-log"
import { MessageSpeaker } from "@vex/core/protocol/second-opinion"
import type { EventRow, MessageRow } from "@vex/server/database/bot-agent"

/** BotAgent rows → the shapes the rest of the app speaks. Pure. */

/** An `events` row → the record the browser and engines read. */
export function toEventRecord(row: EventRow): EventRecord {
  return {
    seq: row.seq,
    threadId: row.thread_id,
    turnId: row.turn_id,
    at: row.at,
    event: LogEvent.parse(JSON.parse(row.payload)),
  }
}

/** A `messages` row → the chat bubble both sides render. */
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

  if (row.attachments) message.attachments = AttachmentRefs.parse(JSON.parse(row.attachments))

  if (row.speaker) message.speaker = MessageSpeaker.parse(JSON.parse(row.speaker))

  return message
}
