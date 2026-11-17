import { type CardChange, cardChangeFor } from "@vex/core/chat/cards"
import { type MessageChange, messageChangeFor, TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
import { ApprovalMode, ThreadSummary } from "@vex/core/protocol/bot-socket"
import type { CheckpointRef } from "@vex/core/protocol/engine-event"
import type { EventRecord, LogEvent } from "@vex/core/protocol/event-log"
import { isNumber, isString, isUndefined } from "@vex/core/shared/guards"
import {
  CardRow,
  EventRow,
  MessageRow,
  RuleRow,
  type TURN_OUTCOMES,
  TurnRow,
} from "@vex/server/database/bot-agent"
import { toChatProject, toChatRunner } from "@vex/server/projects/chat-project-store"

import { chatLinksByThread } from "./chat-link-store"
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

      if (!isUndefined(change.closes)) {
        storage.sql.exec("UPDATE messages SET status = 'done' WHERE first_seq = ?", change.closes)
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

/** One tool call's `tool_start` and `tool_end` records (either may be missing), by turn and call. */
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

/** Whether any of the bot's chats has a turn running. */
export function hasOpenTurn(storage: DurableObjectStorage): boolean {
  return storage.sql.exec("SELECT 1 FROM turns WHERE ended_at IS NULL LIMIT 1").toArray().length > 0
}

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

export function threadMessages(storage: DurableObjectStorage, threadId: number) {
  return storage.sql
    .exec("SELECT * FROM messages WHERE thread_id = ? ORDER BY first_seq", threadId)
    .toArray()
    .map((row) => toChatMessage(MessageRow.parse(row)))
}

/** Short previews of all chat messages, including those outside the replay window. */
export function threadMessageTrail(
  storage: DurableObjectStorage,
  threadId: number,
  afterSeq: number,
) {
  return storage.sql
    .exec(
      `SELECT id, thread_id, turn_id, role, substr(text, 1, 320) AS text, status,
              first_seq, last_seq, attachments, speaker
       FROM messages WHERE thread_id = ? AND first_seq > ? ORDER BY first_seq LIMIT ?`,
      threadId,
      afterSeq,
      TRAIL_PAGE_SIZE,
    )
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

/** Saved rules as a map from action class to mode, for `decide`. */
export function rulesOf(storage: DurableObjectStorage): Map<string, RuleRow["mode"]> {
  const rows = storage.sql
    .exec("SELECT * FROM rules")
    .toArray()
    .map((row) => RuleRow.parse(row))

  return new Map(rows.map((row) => [row.action_class, row.mode]))
}

export function saveRule(
  storage: DurableObjectStorage,
  actionClass: string,
  mode: RuleRow["mode"],
  now: number,
): void {
  storage.sql.exec(
    `INSERT INTO rules (action_class, mode, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (action_class) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`,
    actionClass,
    mode,
    now,
  )
}

export function cardById(storage: DurableObjectStorage, cardId: string): CardRow | null {
  const [row] = storage.sql.exec("SELECT * FROM cards WHERE id = ?", cardId).toArray()

  return row ? CardRow.parse(row) : null
}

/**
 * How many times in a row the user allowed `action` on a card: allowed cards since the last denied
 * one. Expired cards do not break the streak.
 */
export function allowStreak(storage: DurableObjectStorage, action: string): number {
  const [row] = storage.sql
    .exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM cards WHERE action = ? AND state = 'allowed' AND opened_seq > COALESCE(
         (SELECT MAX(opened_seq) FROM cards WHERE action = ? AND state = 'denied'), 0)`,
      action,
      action,
    )
    .toArray()

  return row?.n ?? 0
}

export function openCards(storage: DurableObjectStorage): CardRow[] {
  return storage.sql
    .exec("SELECT * FROM cards WHERE state = 'open'")
    .toArray()
    .map((row) => CardRow.parse(row))
}

export function deleteRule(storage: DurableObjectStorage, actionClass: string): void {
  storage.sql.exec("DELETE FROM rules WHERE action_class = ?", actionClass)
}

/**
 * The CLI session id `engineId` may continue in a thread: the stored one when that engine (or, for
 * older chats, an unnamed one) opened it, else null so the engine starts fresh with the handoff.
 */
export function resumeCursorOf(
  storage: DurableObjectStorage,
  threadId: number,
  engineId: string,
): string | null {
  const [row] = storage.sql
    .exec<{ resume_cursor: string | null; resume_engine: string | null }>(
      "SELECT resume_cursor, resume_engine FROM threads WHERE id = ?",
      threadId,
    )
    .toArray()

  if (!row || (row.resume_engine !== null && row.resume_engine !== engineId)) return null

  return row.resume_cursor
}

/** Keeps a thread's CLI session id and the engine it belongs to; null clears both. */
export function setResumeCursor(
  storage: DurableObjectStorage,
  threadId: number,
  cursor: string | null,
  engineId: string | null = null,
): void {
  storage.sql.exec(
    "UPDATE threads SET resume_cursor = ?, resume_engine = ? WHERE id = ?",
    cursor,
    cursor === null ? null : engineId,
    threadId,
  )
}

/** The instructions hash a chat's CLI session last got (see `threads.persona_hash`). */
export function personaHashOf(storage: DurableObjectStorage, threadId: number): string | null {
  const [row] = storage.sql
    .exec<{ persona_hash: string | null }>(
      "SELECT persona_hash FROM threads WHERE id = ?",
      threadId,
    )
    .toArray()

  return row?.persona_hash ?? null
}

export function setPersonaHash(storage: DurableObjectStorage, threadId: number, hash: string) {
  storage.sql.exec("UPDATE threads SET persona_hash = ? WHERE id = ?", hash, threadId)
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

export function renameThread(storage: DurableObjectStorage, threadId: number, title: string): void {
  storage.sql.exec(
    "UPDATE threads SET title = ?, title_source = 'user' WHERE id = ?",
    title,
    threadId,
  )
}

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
