import type { AttachmentRef } from "@vex/core/attachments/schema"
import { type CardChange, cardChangeFor } from "@vex/core/chat/cards"
import type { EventRecord, LogEvent } from "@vex/core/chat/events"
import { type MessageChange, messageChangeFor } from "@vex/core/chat/messages"
import type { MessageOrigin } from "@vex/core/chat/provenance"
import { isUndefined } from "@vex/core/utils/guards"
import { EventRow, MessageRow, TurnRow } from "@vex/server/database/bot-agent"
import { copyChatProject } from "@vex/server/projects/chat-project-store"

import { toChatMessage, toEventRecord } from "./rows"
import { createThread, endTurn, startTurn, titleFromFirstMessage } from "./thread-store"

function applyToTable(storage: DurableObjectStorage, change: MessageChange): void {
  switch (change.kind) {
    case "open": {
      const m = change.message

      if (!isUndefined(change.closes)) {
        storage.sql.exec("UPDATE messages SET status = 'done' WHERE first_seq = ?", change.closes)
      }

      storage.sql.exec(
        `INSERT INTO messages
          (thread_id, turn_id, role, text, status, first_seq, last_seq, attachments, speaker, origin)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.threadId,
        m.turnId,
        m.role,
        m.text,
        m.status,
        m.firstSeq,
        m.lastSeq,
        m.attachments?.length ? JSON.stringify(m.attachments) : null,
        m.speaker ? JSON.stringify(m.speaker) : null,
        m.origin ?? null,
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
        "UPDATE messages SET text = text || ?, status = ?, last_seq = ? WHERE first_seq = ?",
        change.delta ?? "",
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

/** Appends an event, its projections and an optional synchronous SQL write in one transaction. */
export function appendEvent(
  storage: DurableObjectStorage,
  entry: { threadId: number; turnId: number; event: LogEvent; at: number },
  writeWithEvent?: (storage: DurableObjectStorage) => undefined,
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
    applyCardChange(storage, cardChangeFor(record))
    writeWithEvent?.(storage)

    return record
  })
}

/** A committed first message and whether it supplied the thread's first title. */
export interface AdmittedTurn {
  record: EventRecord
  titled: boolean
}

/**
 * Creates the turn and first message atomically, consuming the queued item only on commit.
 * `origin` records who put the message in the user's slot, for the permission gate; null for a
 * queued row written before origins were recorded.
 */
export function admitUserTurn(
  storage: DurableObjectStorage,
  threadId: number,
  text: string,
  clientId: string,
  attachments: readonly AttachmentRef[],
  origin: MessageOrigin | null = null,
  queuedId?: number,
): AdmittedTurn {
  const message: Extract<LogEvent, { type: "user_msg" }> = { type: "user_msg", text, clientId }

  if (origin) message.origin = origin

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

interface BranchCut {
  threadId: number
  throughTurnId: number
  title: string
  now: number
}

/**
 * Copies a chat's turns up to and including `throughTurnId` into a new chat titled `title`: each
 * turn again (same times and outcome) with its events, minus cards. User messages get fresh client
 * ids, since those are unique. Returns the new chat's id and the records it appended, oldest first.
 * The caller refuses a chat with a running turn.
 */
export function branchThread(storage: DurableObjectStorage, input: BranchCut) {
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
          ? {
              ...record.event,
              clientId: `branch:${threadId}:${record.seq}`,
              origin: record.event.origin === "user" ? undefined : record.event.origin,
            }
          : record.event

      records.push(appendEvent(storage, { threadId, turnId, event, at: record.at }))
    }

    endTurn(storage, turnId, turn.outcome ?? "interrupted", turn.ended_at ?? turn.started_at)
  }

  return { threadId, records }
}

/** A branch request can be replayed only with the same source chat and turn. */
export function branchForRequest(
  storage: DurableObjectStorage,
  input: Pick<BranchCut, "threadId" | "throughTurnId"> & { requestId: string },
): number | "conflict" | null {
  const [receipt] = storage.sql
    .exec<{ thread_id: number; source_thread_id: number; through_turn_id: number }>(
      "SELECT thread_id, source_thread_id, through_turn_id FROM branches WHERE request_id = ?",
      input.requestId,
    )
    .toArray()

  if (!receipt) return null

  return receipt.source_thread_id === input.threadId &&
    receipt.through_turn_id === input.throughTurnId
    ? receipt.thread_id
    : "conflict"
}

/** Commits a regular branch, workspace and receipt together; null without a finished source cut. */
export function createChatBranch(
  storage: DurableObjectStorage,
  input: BranchCut & { requestId: string },
): number | null {
  return storage.transactionSync(() => {
    const [cut] = storage.sql
      .exec(
        "SELECT 1 FROM turns WHERE id = ? AND thread_id = ? AND ended_at IS NOT NULL",
        input.throughTurnId,
        input.threadId,
      )
      .toArray()

    if (!cut) return null

    const branch = branchThread(storage, input)

    copyChatProject(storage, input.threadId, branch.threadId)
    storage.sql.exec(
      `INSERT INTO branches (request_id, thread_id, source_thread_id, through_turn_id, created_at)
        VALUES (?, ?, ?, ?, ?)`,
      input.requestId,
      branch.threadId,
      input.threadId,
      input.throughTurnId,
      input.now,
    )

    return branch.threadId
  })
}
