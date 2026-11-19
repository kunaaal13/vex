import type { AttachmentRef } from "@vex/core/attachments/schema"
import { type CardChange, cardChangeFor } from "@vex/core/chat/cards"
import type { EventRecord, LogEvent } from "@vex/core/chat/events"
import { type MessageChange, messageChangeFor } from "@vex/core/chat/messages"
import { isNumber, isUndefined } from "@vex/core/utils/guards"
import { EventRow, MessageRow, TurnRow } from "@vex/server/database/bot-agent"

import { loggedText } from "./history-store"
import { toChatMessage, toEventRecord } from "./rows"
import { createThread, endTurn, startTurn, titleFromFirstMessage } from "./thread-store"

/** Where a message's seq range ends in its row, while the message's text is still streaming. */
function lastSeqOfMessage(storage: DurableObjectStorage, firstSeq: number): number | null {
  const [row] = storage.sql
    .exec<{ last_seq: number }>("SELECT last_seq FROM messages WHERE first_seq = ?", firstSeq)
    .toArray()

  return isNumber(row?.last_seq) ? row.last_seq : null
}

/**
 * Writes a message's text once, from the log: every `text` delta its seq range covers, then what
 * its close added (a failure's words). Delta writes move `last_seq` only, so a long reply never
 * rewrites a growing column.
 */
function settleMessage(
  storage: DurableObjectStorage,
  input: { firstSeq: number; status: "done" | "error"; lastSeq?: number; delta?: string },
): void {
  const lastSeq = input.lastSeq ?? lastSeqOfMessage(storage, input.firstSeq)

  if (lastSeq === null) return

  storage.sql.exec(
    "UPDATE messages SET text = ?, status = ?, last_seq = ? WHERE first_seq = ?",
    `${loggedText(storage, input.firstSeq, lastSeq)}${input.delta ?? ""}`,
    input.status,
    lastSeq,
    input.firstSeq,
  )
}

function applyToTable(storage: DurableObjectStorage, change: MessageChange): void {
  switch (change.kind) {
    case "open": {
      const m = change.message

      // A message steered into a running turn ends the reply before it, which settles here.
      if (!isUndefined(change.closes)) {
        settleMessage(storage, { firstSeq: change.closes, status: "done" })
      }

      storage.sql.exec(
        `INSERT INTO messages
          (thread_id, turn_id, role, text, status, first_seq, last_seq, attachments, speaker)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.threadId,
        m.turnId,
        m.role,
        m.text,
        m.status,
        m.firstSeq,
        m.lastSeq,
        m.attachments?.length ? JSON.stringify(m.attachments) : null,
        m.speaker ? JSON.stringify(m.speaker) : null,
      )

      break
    }

    case "append": {
      storage.sql.exec(
        "UPDATE messages SET last_seq = ? WHERE first_seq = ?",
        change.seq,
        change.firstSeq,
      )

      break
    }

    case "close": {
      settleMessage(storage, {
        firstSeq: change.firstSeq,
        status: change.status,
        lastSeq: change.seq,
        ...(change.delta === undefined ? {} : { delta: change.delta }),
      })

      break
    }

    case "none": {
      break
    }
  }
}

function applyCardChange(storage: DurableObjectStorage, change: CardChange): void {
  if (change.kind === "open") {
    const card = change.card

    storage.sql.exec(
      `INSERT INTO cards (id, thread_id, turn_id, action, detail, state, opened_seq)
        VALUES (?, ?, ?, ?, ?, 'open', ?)`,
      card.id,
      card.threadId,
      card.turnId,
      card.action,
      card.detail,
      card.openedSeq,
    )
  }

  if (change.kind === "close") {
    storage.sql.exec(
      "UPDATE cards SET state = ?, closed_seq = ? WHERE id = ? AND state = 'open'",
      change.state,
      change.seq,
      change.id,
    )
  }
}

/** Appends one event and folds it into `messages` and `cards`, atomically. Returns the stored record. */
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

    storage.sql.exec(
      "UPDATE threads SET last_at = ? WHERE id = ? AND (last_at IS NULL OR last_at < ?)",
      entry.at,
      entry.threadId,
      entry.at,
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
    applyCardChange(storage, cardChangeFor(record))

    return record
  })
}

/** A committed first message and whether it supplied the thread's first title. */
export interface AdmittedTurn {
  record: EventRecord
  titled: boolean
}

/** Creates the turn and first message atomically, consuming the queued item only on commit. */
export function admitUserTurn(
  storage: DurableObjectStorage,
  threadId: number,
  text: string,
  clientId: string,
  attachments: readonly AttachmentRef[],
  queuedId?: number,
): AdmittedTurn {
  const message: Extract<LogEvent, { type: "user_msg" }> = { type: "user_msg", text, clientId }

  if (attachments.length > 0) message.attachments = [...attachments]

  const title = text || attachments.map((ref) => ref.name).join(", ")

  return storage.transactionSync(() => {
    const at = Date.now()
    const turnId = startTurn(storage, threadId, at)
    const record = appendEvent(storage, { threadId, turnId, event: message, at })
    const titled = titleFromFirstMessage(storage, threadId, title)

    if (!isUndefined(queuedId)) {
      storage.sql.exec("DELETE FROM queued WHERE thread_id = ? AND id = ?", threadId, queuedId)
    }

    return { record, titled }
  })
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

  return open.map((turn) =>
    storage.transactionSync(() => {
      const record = appendEvent(storage, {
        threadId: turn.thread_id,
        turnId: turn.id,
        event: { type: "error", message: "The reply was interrupted. Send your message again." },
        at: now,
      })

      endTurn(storage, turn.id, "interrupted", now)

      return record
    }),
  )
}

/** Card events stay with the chat they were answered in; a branch carries the conversation only. */
const UNBRANCHED_EVENTS = new Set(["approval", "answer", "question"])

/**
 * Copies a chat's turns up to and including `throughTurnId` into a new chat titled `title`: each
 * turn again (same times and outcome) with its events, minus cards. User messages get fresh client
 * ids, since those are unique. Returns the new chat's id and the records it appended, oldest first.
 * The caller refuses a chat with a running turn.
 */
export function branchThread(
  storage: DurableObjectStorage,
  input: { threadId: number; throughTurnId: number; title: string; now: number },
) {
  const threadId = createThread(storage, input.now, input.title)
  const records: EventRecord[] = []

  const turns = storage.sql
    .exec(
      "SELECT * FROM turns WHERE thread_id = ? AND id <= ? ORDER BY id",
      input.threadId,
      input.throughTurnId,
    )
    .toArray()
    .map((row) => TurnRow.parse(row))

  for (const turn of turns) {
    const turnId = startTurn(storage, threadId, turn.started_at)

    const events = storage.sql
      .exec("SELECT * FROM events WHERE turn_id = ? ORDER BY seq", turn.id)
      .toArray()
      .map((row) => toEventRecord(EventRow.parse(row)))

    for (const record of events) {
      if (UNBRANCHED_EVENTS.has(record.event.type)) continue

      const event =
        record.event.type === "user_msg"
          ? { ...record.event, clientId: `branch:${threadId}:${record.seq}` }
          : record.event

      records.push(appendEvent(storage, { threadId, turnId, event, at: record.at }))
    }

    endTurn(storage, turnId, turn.outcome ?? "interrupted", turn.ended_at ?? turn.started_at)
  }

  return { threadId, records }
}
