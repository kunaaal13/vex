import { ThreadSummary } from "@vex/core/chat/schema"
import { ApprovalMode } from "@vex/core/rules/schema"
import { isNumber, isString } from "@vex/core/utils/guards"
import { type TURN_OUTCOMES, TurnRow } from "@vex/server/database/bot-agent"
import { toChatProject, toChatRunner } from "@vex/server/projects/chat-project-store"

import { chatLinksByThread } from "./chat-link-store"
import { threadMessages } from "./history-store"

type TurnOutcome = (typeof TURN_OUTCOMES)[number]

/** Whether a thread exists, including archived chats. */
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

/** Starts a turn and returns its id. */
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

/** Ends a running turn without changing an already finished turn. */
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

/** Whether any of the bot's chats has a turn running. */
export function hasOpenTurn(storage: DurableObjectStorage): boolean {
  return storage.sql.exec("SELECT 1 FROM turns WHERE ended_at IS NULL LIMIT 1").toArray().length > 0
}

/** Titles from a first message are cut to this many characters. */
const AUTO_TITLE_LENGTH = 60

/** The bot's chats that are not archived, most recently active first. */
export function listThreads(storage: DurableObjectStorage): ThreadSummary[] {
  const links = chatLinksByThread(storage)

  return storage.sql
    .exec(
      `SELECT t.id, t.title, t.created_at, t.approval_mode, s.parent_thread_id AS side_of, s.forked_seq,
          t.project_id, t.environment, t.worktree_path, t.branch, t.runs_on,
          COALESCE(MAX(e.at), t.created_at) AS last_at
        FROM threads t LEFT JOIN events e ON e.thread_id = t.id
          LEFT JOIN side_chats s ON s.thread_id = t.id
        WHERE t.archived = 0
        GROUP BY t.id
        ORDER BY last_at DESC, t.id DESC`,
    )
    .toArray()
    .map((row) =>
      ThreadSummary.parse({
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        lastAt: row.last_at,
        approvalMode: row.approval_mode,
        side: isNumber(row.side_of) ? { parentId: row.side_of, forkedSeq: row.forked_seq } : null,
        project: toChatProject(row),
        runner: toChatRunner(row),
        link: isNumber(row.id) ? (links.get(row.id) ?? null) : null,
      }),
    )
}

/** A chat's approval mode; a missing chat asks. */
export function approvalModeOf(storage: DurableObjectStorage, threadId: number): ApprovalMode {
  const [row] = storage.sql
    .exec("SELECT approval_mode FROM threads WHERE id = ?", threadId)
    .toArray()

  return ApprovalMode.catch("ask").parse(row?.approval_mode)
}

/** Sets the approval mode for a chat. */
export function setApprovalMode(
  storage: DurableObjectStorage,
  threadId: number,
  mode: ApprovalMode,
): void {
  storage.sql.exec("UPDATE threads SET approval_mode = ? WHERE id = ?", mode, threadId)
}

/** Opens a new, empty chat and returns its id. */
export function createThread(
  storage: DurableObjectStorage,
  now: number,
  title: string | null = null,
) {
  const [row] = storage.sql
    .exec("INSERT INTO threads (title, created_at) VALUES (?, ?) RETURNING id", title, now)
    .toArray()

  const id = row?.id

  if (!isNumber(id)) throw new Error("The new chat was not created")

  return id
}

/** Sets a user-written title that automatic naming cannot replace. */
export function renameThread(storage: DurableObjectStorage, threadId: number, title: string): void {
  storage.sql.exec(
    "UPDATE threads SET title = ?, title_source = 'user' WHERE id = ?",
    title,
    threadId,
  )
}

/** Hides a chat from the active thread list. */
export function archiveThread(storage: DurableObjectStorage, threadId: number): void {
  storage.sql.exec("UPDATE threads SET archived = 1 WHERE id = ?", threadId)
}

/** A chat without a title takes one from its first message. Returns whether it changed. */
export function titleFromFirstMessage(
  storage: DurableObjectStorage,
  threadId: number,
  text: string,
): boolean {
  const firstLine = text.trim().split("\n")[0]?.trim() ?? ""

  const title =
    firstLine.length > AUTO_TITLE_LENGTH
      ? `${firstLine.slice(0, AUTO_TITLE_LENGTH - 1)}…`
      : firstLine

  if (!title) return false

  return (
    storage.sql.exec(
      "UPDATE threads SET title = ?, title_source = 'auto' WHERE id = ? AND title IS NULL",
      title,
      threadId,
    ).rowsWritten > 0
  )
}

/** Gives untitled chats that already have messages a title from their first one (older chats). */
export function backfillThreadTitles(storage: DurableObjectStorage): void {
  const rows = storage.sql
    .exec(
      `SELECT t.id, (SELECT m.text FROM messages m WHERE m.thread_id = t.id AND m.role = 'user'
          ORDER BY m.first_seq LIMIT 1) AS first_text
        FROM threads t WHERE t.title IS NULL`,
    )
    .toArray()

  for (const row of rows) {
    if (isNumber(row.id) && isString(row.first_text)) {
      titleFromFirstMessage(storage, row.id, row.first_text)
    }
  }
}

/**
 * A chat's first exchange, when it still carries an automatic title and holds only that one user
 * message: the moment to name it properly. Null otherwise.
 */
export function firstExchangeToName(
  storage: DurableObjectStorage,
  threadId: number,
): { user: string; reply: string } | null {
  const [thread] = storage.sql
    .exec("SELECT title_source FROM threads WHERE id = ?", threadId)
    .toArray()

  if (!thread || (thread.title_source !== null && thread.title_source !== "auto")) return null

  const messages = threadMessages(storage, threadId).filter((message) => message.status === "done")
  const users = messages.filter((message) => message.role === "user")
  const [user] = users

  // A reply split by tool calls is several bubbles of one turn: join them.
  const reply = messages
    .flatMap((message) =>
      message.role === "assistant" && message.turnId === user?.turnId ? [message.text] : [],
    )
    .join("\n\n")

  if (users.length !== 1 || !user || !reply) return null

  return { user: user.text, reply }
}

/** Sets a model-written title unless the user renamed the chat meanwhile. Returns whether it did. */
export function setModelTitle(storage: DurableObjectStorage, threadId: number, title: string) {
  return (
    storage.sql.exec(
      `UPDATE threads SET title = ?, title_source = 'model'
        WHERE id = ? AND COALESCE(title_source, 'auto') = 'auto'`,
      title,
      threadId,
    ).rowsWritten > 0
  )
}
