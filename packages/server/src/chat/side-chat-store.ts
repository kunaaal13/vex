import { type ChatNote, sideMessagesAfter } from "@vex/core/chat/side-chats"
import { branchThread } from "@vex/server/chat/event-store"
import { lastSeqOf, threadMessages } from "@vex/server/chat/history-store"
import { EventRow, SideChatRow } from "@vex/server/database/bot-agent"
import { copyChatProject } from "@vex/server/projects/chat-project-store"

import { toEventRecord } from "./rows"

/** A BotAgent's side chats (`side_chats`) and the notes they brought back, in its SQLite. */

/** A side-chat request can be replayed only in its original parent with its original question. */
export function sideChatForRequest(
  storage: DurableObjectStorage,
  requestId: string,
  parentThreadId: number,
  questionHash: string,
): { threadId: number; legacy: boolean } | "conflict" | null {
  const [receipt] = storage.sql
    .exec<{ thread_id: number; parent_thread_id: number; question_hash: string | null }>(
      "SELECT thread_id, parent_thread_id, question_hash FROM side_chats WHERE request_id = ?",
      requestId,
    )
    .toArray()

  if (!receipt) return null

  if (
    receipt.parent_thread_id !== parentThreadId ||
    (receipt.question_hash !== null && receipt.question_hash !== questionHash)
  ) {
    return "conflict"
  }

  return { threadId: receipt.thread_id, legacy: receipt.question_hash === null }
}

/** The side chat row of a chat, or null for an ordinary chat. */
export function sideChatOf(storage: DurableObjectStorage, threadId: number): SideChatRow | null {
  const [row] = storage.sql.exec("SELECT * FROM side_chats WHERE thread_id = ?", threadId).toArray()

  return row ? SideChatRow.parse(row) : null
}

/** The messages and end cursor seen together before preparing a Bring back note. */
export function bringBackSource(storage: DurableObjectStorage, side: SideChatRow) {
  const after = Math.max(side.forked_seq, side.brought_back_seq ?? 0)
  const messages = sideMessagesAfter(threadMessages(storage, side.thread_id), after)
  const through = lastSeqOf(storage, side.thread_id)

  return { messages, through }
}

/** Whether this side chat still has the same fork and Bring back starting cursor. */
export function bringBackSourceCurrent(storage: DurableObjectStorage, side: SideChatRow): boolean {
  const rows = storage.sql
    .exec(
      `SELECT 1 FROM side_chats WHERE thread_id = ? AND request_id = ? AND parent_thread_id = ?
       AND forked_seq = ? AND brought_back_seq IS ?`,
      side.thread_id,
      side.request_id,
      side.parent_thread_id,
      side.forked_seq,
      side.brought_back_seq,
    )
    .toArray()

  return rows.length > 0
}

/** The newest finished turn of a chat, or null while it has none. */
export function lastEndedTurn(storage: DurableObjectStorage, threadId: number): number | null {
  const row = storage.sql
    .exec<{ id: number | null }>(
      "SELECT MAX(id) AS id FROM turns WHERE thread_id = ? AND ended_at IS NOT NULL",
      threadId,
    )
    .one()

  return row.id
}

/** The newest turn of a chat, running or not, or null while it has none. */
export function lastTurnOf(storage: DurableObjectStorage, threadId: number): number | null {
  const row = storage.sql
    .exec<{ id: number | null }>("SELECT MAX(id) AS id FROM turns WHERE thread_id = ?", threadId)
    .one()

  return row.id
}

/** The chat's turn before `turnId`, or null for its first. */
export function turnBefore(
  storage: DurableObjectStorage,
  threadId: number,
  turnId: number,
): number | null {
  const row = storage.sql
    .exec<{ id: number | null }>(
      "SELECT MAX(id) AS id FROM turns WHERE thread_id = ? AND id < ?",
      threadId,
      turnId,
    )
    .one()

  return row.id
}

/**
 * Forks `threadId` through its newest finished turn into a new side chat titled `title` (a
 * running turn stays in the parent). The fork, workspace placement and receipt commit together.
 * Returns null when the chat has no finished turn to fork from.
 */
export function createSideChat(
  storage: DurableObjectStorage,
  input: { threadId: number; requestId: string; questionHash: string; title: string; now: number },
): number | null {
  const through = lastEndedTurn(storage, input.threadId)

  if (through === null) return null

  return storage.transactionSync(() => {
    const fork = branchThread(storage, {
      threadId: input.threadId,
      throughTurnId: through,
      title: input.title,
      now: input.now,
    })

    storage.sql.exec(
      `INSERT INTO side_chats (thread_id, parent_thread_id, request_id, forked_seq, created_at, question_hash)
        VALUES (?, ?, ?, ?, ?, ?)`,
      fork.threadId,
      input.threadId,
      input.requestId,
      lastSeqOf(storage, fork.threadId),
      input.now,
      input.questionHash,
    )
    copyChatProject(storage, input.threadId, fork.threadId)

    return fork.threadId
  })
}

/** Marks what a side chat brought back, so the next "Bring back" starts after `seq`. */
export function markBroughtBack(storage: DurableObjectStorage, threadId: number, seq: number) {
  storage.sql.exec("UPDATE side_chats SET brought_back_seq = ? WHERE thread_id = ?", seq, threadId)
}

/** The notes side chats brought back into a chat, oldest first. */
export function notesOf(storage: DurableObjectStorage, threadId: number): ChatNote[] {
  return storage.sql
    .exec("SELECT * FROM events WHERE thread_id = ? AND type = 'note' ORDER BY seq", threadId)
    .toArray()
    .flatMap((row) => {
      const record = toEventRecord(EventRow.parse(row))

      return record.event.type === "note"
        ? [
            {
              seq: record.seq,
              turnId: record.turnId,
              text: record.event.text,
              from: record.event.from,
            },
          ]
        : []
    })
}
