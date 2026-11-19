import type { EventRecord, LogEvent } from "@vex/core/chat/events"
import { type ChatMessage, TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
import type { CheckpointRef } from "@vex/core/engines/events"
import { isNumber, isString, isUndefined } from "@vex/core/utils/guards"
import { EventRow, MessageRow } from "@vex/server/database/bot-agent"

import { toChatMessage, toEventRecord } from "./rows"

/** The turn a client id already started, so a repeated send is a no-op. */
export function turnOfClientId(storage: DurableObjectStorage, clientId: string): number | null {
  const [row] = storage.sql
    .exec("SELECT turn_id FROM events WHERE client_id = ?", clientId)
    .toArray()

  return row ? Number(row.turn_id) : null
}

/** The client id of the user message that opened a turn, or null (a background turn has none). */
export function clientIdOfTurn(storage: DurableObjectStorage, turnId: number): string | null {
  const [row] = storage.sql
    .exec(
      "SELECT client_id FROM events WHERE turn_id = ? AND type = 'user_msg' ORDER BY seq LIMIT 1",
      turnId,
    )
    .toArray()

  return isString(row?.client_id) ? row.client_id : null
}

/** A thread's events after `fromSeq`, oldest first. */
export function eventsAfter(
  storage: DurableObjectStorage,
  threadId: number,
  fromSeq: number,
): EventRecord[] {
  return storage.sql
    .exec("SELECT * FROM events WHERE thread_id = ? AND seq > ? ORDER BY seq", threadId, fromSeq)
    .toArray()
    .map((row) => toEventRecord(EventRow.parse(row)))
}

/** The newest seq in a thread's log, or 0 while it is empty. */
export function lastSeqOf(storage: DurableObjectStorage, threadId: number): number {
  const row = storage.sql
    .exec<{ seq: number | null }>(
      "SELECT MAX(seq) AS seq FROM events WHERE thread_id = ?",
      threadId,
    )
    .one()

  return row.seq ?? 0
}

/** A page of a thread's log: whole turns from `fromTurn` on (0: from the first). */
export interface ThreadSlice {
  records: EventRecord[]
  fromTurn: number
  hasEarlier: boolean
}

/**
 * The turns holding about the newest `messages` bubbles, before `beforeTurn` when given (an older
 * page) or up to now (a chat opening, which also reaches back to any turn with an open card).
 * Whole turns only, so a turn's tool calls, cards, plans and timing all come with it.
 */
export function threadWindow(
  storage: DurableObjectStorage,
  threadId: number,
  { messages, beforeTurn }: { messages: number; beforeTurn?: number | undefined },
): ThreadSlice {
  const below = beforeTurn ?? Number.MAX_SAFE_INTEGER

  const [edge] = storage.sql
    .exec<{ turn_id: number }>(
      `SELECT turn_id FROM messages WHERE thread_id = ? AND turn_id < ?
        ORDER BY id DESC LIMIT 1 OFFSET ?`,
      threadId,
      below,
      Math.max(0, messages - 1),
    )
    .toArray()

  const [card] = isNumber(beforeTurn)
    ? []
    : storage.sql
        .exec<{ turn_id: number | null }>(
          "SELECT MIN(turn_id) AS turn_id FROM cards WHERE thread_id = ? AND state = 'open'",
          threadId,
        )
        .toArray()

  const fromTurn = Math.min(edge?.turn_id ?? 0, card?.turn_id ?? Number.MAX_SAFE_INTEGER)

  const records = storage.sql
    .exec(
      "SELECT * FROM events WHERE thread_id = ? AND turn_id >= ? AND turn_id < ? ORDER BY seq",
      threadId,
      fromTurn,
      below,
    )
    .toArray()
    .map((row) => toEventRecord(EventRow.parse(row)))

  const earlier =
    fromTurn > 0 &&
    storage.sql
      .exec("SELECT 1 FROM events WHERE thread_id = ? AND turn_id < ? LIMIT 1", threadId, fromTurn)
      .toArray().length > 0

  return { records, fromTurn, hasEarlier: earlier }
}

/** A window of whole turns after a historical turn. */
export function threadWindowAfter(
  storage: DurableObjectStorage,
  threadId: number,
  afterTurn: number,
  messages: number,
) {
  const [edge] = storage.sql
    .exec<{ turn_id: number }>(
      `SELECT turn_id FROM messages WHERE thread_id = ? AND turn_id > ?
       ORDER BY turn_id, first_seq LIMIT 1 OFFSET ?`,
      threadId,
      afterTurn,
      Math.max(0, messages - 1),
    )
    .toArray()
  const records = storage.sql
    .exec(
      "SELECT * FROM events WHERE thread_id = ? AND turn_id > ? AND turn_id <= ? ORDER BY seq",
      threadId,
      afterTurn,
      edge?.turn_id ?? Number.MAX_SAFE_INTEGER,
    )
    .toArray()
    .map((row) => toEventRecord(EventRow.parse(row)))
  const throughTurn = records.reduce(
    (highest, record) => Math.max(highest, record.turnId),
    afterTurn,
  )
  const hasLater =
    storage.sql
      .exec(
        "SELECT 1 FROM events WHERE thread_id = ? AND turn_id > ? LIMIT 1",
        threadId,
        throughTurn,
      )
      .toArray().length > 0

  return { records, throughTurn, hasLater }
}

/** The `changes` event stored at `seq`, or null when there is none there. */
export function changesAt(
  storage: DurableObjectStorage,
  seq: number,
): Extract<LogEvent, { type: "changes" }> | null {
  const [row] = storage.sql
    .exec("SELECT * FROM events WHERE seq = ? AND type = 'changes'", seq)
    .toArray()

  if (!row) return null

  const { event } = toEventRecord(EventRow.parse(row))

  return event.type === "changes" ? event : null
}

/**
 * The checkpoint before the first turn from `fromTurnId` on that changed files and kept its
 * before-capture: reverting to it undoes what those turns did. Null when none did.
 */
export function revertRefFrom(
  storage: DurableObjectStorage,
  threadId: number,
  fromTurnId: number,
): CheckpointRef | null {
  const rows = storage.sql
    .exec(
      `SELECT * FROM events WHERE thread_id = ? AND turn_id >= ? AND type = 'changes'
        ORDER BY turn_id, seq`,
      threadId,
      fromTurnId,
    )
    .toArray()

  for (const row of rows) {
    const { event } = toEventRecord(EventRow.parse(row))

    if (event.type === "changes" && event.turnRef) return event.turnRef
  }

  return null
}

/** One tool call's start and end records, either of which may be missing. */
export function toolCallRecords(
  storage: DurableObjectStorage,
  threadId: number,
  turnId: number,
  callId: string,
) {
  const records = storage.sql
    .exec(
      `SELECT * FROM events WHERE thread_id = ? AND turn_id = ?
        AND type IN ('tool_start', 'tool_end') ORDER BY seq`,
      threadId,
      turnId,
    )
    .toArray()
    .map((row) => toEventRecord(EventRow.parse(row)))

  const ofCall = records.filter(
    (record) =>
      (record.event.type === "tool_start" || record.event.type === "tool_end") &&
      record.event.callId === callId,
  )

  return {
    start: ofCall.find((record) => record.event.type === "tool_start"),
    end: ofCall.find((record) => record.event.type === "tool_end"),
  }
}

/** A thread's `tool_start` and `tool_end` records, oldest first. */
export function threadToolEvents(storage: DurableObjectStorage, threadId: number): EventRecord[] {
  return storage.sql
    .exec(
      "SELECT * FROM events WHERE thread_id = ? AND type IN ('tool_start', 'tool_end') ORDER BY seq",
      threadId,
    )
    .toArray()
    .map((row) => toEventRecord(EventRow.parse(row)))
}

/** The newest `limit` of a thread's `tool_start` and `tool_end` records, oldest first. */
export function threadToolEventsTail(
  storage: DurableObjectStorage,
  threadId: number,
  limit: number,
): EventRecord[] {
  return storage.sql
    .exec(
      `SELECT * FROM (
        SELECT * FROM events WHERE thread_id = ? AND type IN ('tool_start', 'tool_end')
          ORDER BY seq DESC LIMIT ?
      ) ORDER BY seq`,
      threadId,
      limit,
    )
    .toArray()
    .map((row) => toEventRecord(EventRow.parse(row)))
}

/** Characters of a message the trail's preview keeps, as the chat rail shows it. */
const TRAIL_PREVIEW_CHARS = 320

/**
 * The reply text the log holds for a message: the `text` deltas its seq range covers, joined in
 * order. A message's row carries its text once it settles; until then this is where it lives.
 */
export function loggedText(
  storage: DurableObjectStorage,
  firstSeq: number,
  lastSeq: number,
): string {
  const deltas = storage.sql
    .exec<{ delta: string | null }>(
      `SELECT json_extract(payload, '$.delta') AS delta FROM events
        WHERE seq BETWEEN ? AND ? AND type = 'text' ORDER BY seq`,
      firstSeq,
      lastSeq,
    )
    .toArray()

  let text = ""

  for (const row of deltas) text += row.delta ?? ""

  return text
}

/**
 * Fills in a still-streaming message's text from the log, cut to `preview` when given. The row's
 * `text` is written when the message settles, so a reader that can meet a running reply reads the
 * deltas instead of a column it would otherwise grow on every flush.
 */
function withLoggedText(
  storage: DurableObjectStorage,
  messages: ChatMessage[],
  preview?: number,
): ChatMessage[] {
  for (const message of messages) {
    if (message.status !== "streaming") continue

    const text = loggedText(storage, message.firstSeq, message.lastSeq)

    message.text = isUndefined(preview) ? text : Array.from(text).slice(0, preview).join("")
  }

  return messages
}

/** A thread's projected messages, oldest first. */
export function threadMessages(storage: DurableObjectStorage, threadId: number) {
  const messages = storage.sql
    .exec("SELECT * FROM messages WHERE thread_id = ? ORDER BY first_seq", threadId)
    .toArray()
    .map((row) => toChatMessage(MessageRow.parse(row)))

  return withLoggedText(storage, messages)
}

/** Short previews of all chat messages, including those outside the replay window. */
export function threadMessageTrail(
  storage: DurableObjectStorage,
  threadId: number,
  afterSeq: number,
) {
  const messages = storage.sql
    .exec(
      `SELECT id, thread_id, turn_id, role, substr(text, 1, ?) AS text, status,
              first_seq, last_seq, attachments, speaker
       FROM messages WHERE thread_id = ? AND first_seq > ? ORDER BY first_seq LIMIT ?`,
      TRAIL_PREVIEW_CHARS,
      threadId,
      afterSeq,
      TRAIL_PAGE_SIZE,
    )
    .toArray()
    .map((row) => toChatMessage(MessageRow.parse(row)))

  return withLoggedText(storage, messages, TRAIL_PREVIEW_CHARS)
}

/**
 * A short digest of recent finished messages across the bot's chats (newest last), for a check-in.
 * `exclude` is the check-in's own chat.
 */
export function recentActivity(storage: DurableObjectStorage, exclude: number, limit = 16): string {
  const rows = storage.sql
    .exec<{ title: string | null; role: string; text: string; first_seq: number }>(
      `SELECT t.title, m.role, m.text, m.first_seq FROM messages m JOIN threads t ON t.id = m.thread_id
        WHERE m.status = 'done' AND m.thread_id != ? AND t.archived = 0
        ORDER BY m.first_seq DESC LIMIT ?`,
      exclude,
      limit,
    )
    .toArray()
    .toReversed()

  return rows
    .map((row) => {
      const text = row.text.replaceAll(/\s+/g, " ").trim()

      return `[${row.title ?? "New chat"}] ${row.role === "user" ? "User" : "You"}: ${text.length > 220 ? `${text.slice(0, 219)}…` : text}`
    })
    .join("\n")
}
