import { EventRow, MessageRow, type TURN_OUTCOMES, TurnRow } from "@kriyabot/database/bot-agent"
import type { EventRecord, LogEvent } from "@kriyabot/protocol/event-log"

import { type MessageChange, messageChangeFor } from "./messages"
import { toChatMessage, toEventRecord } from "./rows"

/** A BotAgent's event log and message projection in its SQLite. Every write is one transaction. */

type TurnOutcome = (typeof TURN_OUTCOMES)[number]

export function threadExists(storage: DurableObjectStorage, threadId: number): boolean {
  return storage.sql.exec("SELECT 1 FROM threads WHERE id = ?", threadId).toArray().length > 0
}

/** The turn still running in a thread, if any. At most one exists per thread. */
export function openTurnOf(storage: DurableObjectStorage, threadId: number): TurnRow | null {
  const [row] = storage.sql
    .exec("SELECT * FROM turns WHERE thread_id = ? AND ended_at IS NULL LIMIT 1", threadId)
    .toArray()

  return row ? TurnRow.parse(row) : null
}

/** The turn a client id already started, so a repeated send is a no-op. */
export function turnOfClientId(storage: DurableObjectStorage, clientId: string): number | null {
  const [row] = storage.sql
    .exec("SELECT turn_id FROM events WHERE client_id = ?", clientId)
    .toArray()

  return row ? Number(row.turn_id) : null
}

export function startTurn(storage: DurableObjectStorage, threadId: number, now: number): number {
  const row = storage.sql
    .exec<{ id: number }>(
      "INSERT INTO turns (thread_id, started_at) VALUES (?, ?) RETURNING id",
      threadId,
      now,
    )
    .one()

  return row.id
}

export function endTurn(
  storage: DurableObjectStorage,
  turnId: number,
  outcome: TurnOutcome,
  now: number,
): void {
  storage.sql.exec(
    "UPDATE turns SET ended_at = ?, outcome = ? WHERE id = ? AND ended_at IS NULL",
    now,
    outcome,
    turnId,
  )
}

function applyToTable(storage: DurableObjectStorage, change: MessageChange): void {
  switch (change.kind) {
    case "open": {
      const m = change.message

      storage.sql.exec(
        `INSERT INTO messages (thread_id, turn_id, role, text, status, first_seq, last_seq)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
        m.threadId,
        m.turnId,
        m.role,
        m.text,
        m.status,
        m.firstSeq,
        m.lastSeq,
      )

      break
    }

    case "append": {
      storage.sql.exec(
        "UPDATE messages SET text = text || ?, last_seq = ? WHERE first_seq = ?",
        change.delta,
        change.seq,
        change.firstSeq,
      )

      break
    }

    case "close": {
      storage.sql.exec(
        "UPDATE messages SET status = ?, last_seq = ? WHERE first_seq = ?",
        change.status,
        change.seq,
        change.firstSeq,
      )

      break
    }

    case "none": {
      break
    }
  }
}

/** Appends one event and folds it into `messages`, atomically. Returns the stored record. */
export function appendEvent(
  storage: DurableObjectStorage,
  entry: { threadId: number; turnId: number; event: LogEvent; at: number },
): EventRecord {
  return storage.transactionSync(() => {
    const clientId = entry.event.type === "user_msg" ? entry.event.clientId : null

    const row = EventRow.parse(
      storage.sql
        .exec(
          `INSERT INTO events (thread_id, turn_id, at, type, client_id, payload)
            VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
          entry.threadId,
          entry.turnId,
          entry.at,
          entry.event.type,
          clientId,
          JSON.stringify(entry.event),
        )
        .one(),
    )

    const record = toEventRecord(row)

    const [open] = storage.sql
      .exec(
        `SELECT * FROM messages WHERE turn_id = ? AND role = 'assistant' AND status = 'streaming'
          ORDER BY id DESC LIMIT 1`,
        entry.turnId,
      )
      .toArray()

    applyToTable(
      storage,
      messageChangeFor(record, open ? toChatMessage(MessageRow.parse(open)) : undefined),
    )

    return record
  })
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

export function threadMessages(storage: DurableObjectStorage, threadId: number) {
  return storage.sql
    .exec("SELECT * FROM messages WHERE thread_id = ? ORDER BY first_seq", threadId)
    .toArray()
    .map((row) => toChatMessage(MessageRow.parse(row)))
}

/**
 * Turns left running by a restart: each gets an `error` event and ends `interrupted`.
 * Call from `onStart`, before any new turn can begin.
 */
export function interruptOpenTurns(storage: DurableObjectStorage, now: number): EventRecord[] {
  const open = storage.sql
    .exec("SELECT * FROM turns WHERE ended_at IS NULL")
    .toArray()
    .map((row) => TurnRow.parse(row))

  return open.map((turn) => {
    const record = appendEvent(storage, {
      threadId: turn.thread_id,
      turnId: turn.id,
      event: { type: "error", message: "The reply was interrupted. Send your message again." },
      at: now,
    })

    endTurn(storage, turn.id, "interrupted", now)

    return record
  })
}
