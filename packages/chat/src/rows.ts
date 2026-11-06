import type { EventRow, MessageRow } from "@kriyabot/database/bot-agent"
import { type EventRecord, LogEvent } from "@kriyabot/protocol/event-log"

import type { ChatMessage } from "./messages"

/** BotAgent rows → the shapes the rest of the app speaks. Pure. */

export function toEventRecord(row: EventRow): EventRecord {
  return {
    seq: row.seq,
    threadId: row.thread_id,
    turnId: row.turn_id,
    at: row.at,
    event: LogEvent.parse(JSON.parse(row.payload)),
  }
}

export function toChatMessage(row: MessageRow): ChatMessage {
  return {
    threadId: row.thread_id,
    turnId: row.turn_id,
    role: row.role,
    text: row.text,
    status: row.status,
    firstSeq: row.first_seq,
    lastSeq: row.last_seq,
  }
}
