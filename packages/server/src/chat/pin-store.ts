import { MAX_PINS, pinExcerpt } from "@vex/core/chat/pins"
import type { PinAuthor, PinnedMessage } from "@vex/core/protocol/bot-socket"
import { MessageRow, PinRow } from "@vex/server/database/bot-agent"

/** A bot's pinned messages in its SQLite (`pins`), across all its chats. */

const toPinned = (row: PinRow): PinnedMessage => ({
  seq: row.seq,
  threadId: row.thread_id,
  role: row.role,
  excerpt: row.excerpt,
  by: row.by,
  at: row.at,
})

/** Every pin of the bot, newest pin first. */
export function listPins(storage: DurableObjectStorage): PinnedMessage[] {
  return storage.sql
    .exec("SELECT * FROM pins ORDER BY at DESC, seq DESC")
    .toArray()
    .map((row) => toPinned(PinRow.parse(row)))
}

/** How pinning went: pinned (or already pinned), no such message, or the bot has `MAX_PINS`. */
export type PinResult =
  | { status: "pinned"; pin: PinnedMessage }
  | { status: "missing" }
  | { status: "full" }

/** Pins the message whose first event is `seq`. Pinning a pinned message changes nothing. */
export function pinMessage(
  storage: DurableObjectStorage,
  seq: number,
  by: PinAuthor,
  now: number,
): PinResult {
  const [pinned] = storage.sql.exec("SELECT * FROM pins WHERE seq = ?", seq).toArray()

  if (pinned) return { status: "pinned", pin: toPinned(PinRow.parse(pinned)) }

  const [found] = storage.sql.exec("SELECT * FROM messages WHERE first_seq = ?", seq).toArray()

  if (!found) return { status: "missing" }

  const [count] = storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM pins").toArray()

  if ((count?.n ?? 0) >= MAX_PINS) return { status: "full" }

  const message = MessageRow.parse(found)

  const row: PinRow = {
    seq,
    thread_id: message.thread_id,
    role: message.role,
    excerpt: pinExcerpt(message.text),
    by,
    at: now,
  }

  storage.sql.exec(
    "INSERT INTO pins (seq, thread_id, role, excerpt, by, at) VALUES (?, ?, ?, ?, ?, ?)",
    row.seq,
    row.thread_id,
    row.role,
    row.excerpt,
    row.by,
    row.at,
  )

  return { status: "pinned", pin: toPinned(row) }
}

/** Unpins one message; true when it was pinned. */
export function unpinMessage(storage: DurableObjectStorage, seq: number): boolean {
  return storage.sql.exec("DELETE FROM pins WHERE seq = ?", seq).rowsWritten > 0
}
