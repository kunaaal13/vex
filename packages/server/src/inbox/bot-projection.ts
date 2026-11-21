import { LogEvent } from "@vex/core/chat/events"
import { inboxCard } from "@vex/core/inbox/inbox"
import type { InboxItem, TurnActivity } from "@vex/core/inbox/schema"
import { CHECK_IN_QUIET } from "@vex/core/routines/watch"
import { hasKey, isString } from "@vex/core/utils/guards"

/** What one BotAgent puts in the user's inbox, read from its own SQLite. */

const clip = (text: string, max = 160) => {
  const flat = text.replaceAll(/\s+/g, " ").trim()

  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function errorText(payload: string | null): string {
  try {
    const parsed: unknown = JSON.parse(payload ?? "{}")

    return hasKey(parsed, "message") && isString(parsed.message)
      ? parsed.message
      : "The reply failed"
  } catch {
    return "The reply failed"
  }
}

/**
 * What turn `turnId` of `threadId` is doing, from its newest text or tool event: writing, using
 * the tool it started last, or thinking (before any, or between tools).
 */
function turnActivity(
  storage: DurableObjectStorage,
  threadId: number,
  turnId: number,
): TurnActivity {
  // Walks the (thread_id, seq) index backwards from the newest event, so it stops at the first hit.
  const [last] = storage.sql
    .exec<{ type: string; payload: string }>(
      `SELECT type, payload FROM events
        WHERE thread_id = ? AND turn_id = ? AND type IN ('text', 'tool_start', 'tool_end')
        ORDER BY seq DESC LIMIT 1`,
      threadId,
      turnId,
    )
    .toArray()

  if (last?.type === "text") return { phase: "writing", tool: null }

  if (last?.type !== "tool_start") return { phase: "thinking", tool: null }

  const start = LogEvent.safeParse(JSON.parse(last.payload))
  const tool = start.success && start.data.type === "tool_start" ? start.data.name : null

  return { phase: "tool", tool }
}

/** How a card item reads in one line, from its action and detail (a question reads as itself). */
export type CardText = (action: string, detail: string) => string

/** Inbox history also includes interactive replies: only the exact marker is quiet here. */
const isQuietInboxReply = (text: string) => text.trim() === CHECK_IN_QUIET

/** Skip quiet completions in just this chat; a non-completed reply still blocks older ones. */
function beforeQuietReply(
  storage: DurableObjectStorage,
  threadId: number,
  beforeId: number,
): { text: string; at: number } | null {
  const earlier = storage.sql.exec<{ status: string; text: string; at: number | null }>(
    `SELECT m.status, m.text, e.at FROM messages m LEFT JOIN events e ON e.seq = m.last_seq
      WHERE m.thread_id = ? AND m.id < ? AND m.role = 'assistant'
        AND m.last_seq > COALESCE((SELECT seq FROM thread_seen WHERE thread_id = ?), 0)
      ORDER BY m.id DESC`,
    threadId,
    beforeId,
    threadId,
  )

  for (const { status, text, at } of earlier) {
    if (status !== "done" || at === null) return null

    if (!isQuietInboxReply(text)) return { text, at }
  }

  return null
}

/**
 * This bot's inbox items: open cards (each carrying the card, see `inboxCard`), limits,
 * self-paused routines, running turns, unread and failed replies.
 */
export function inboxItems(
  storage: DurableObjectStorage,
  botId: number,
  cardText: CardText,
): InboxItem[] {
  const titles = new Map(
    storage.sql
      .exec<{ id: number; title: string | null }>(
        "SELECT id, title FROM threads WHERE archived = 0",
      )
      .toArray()
      .map((row) => [row.id, row.title ?? "New chat"]),
  )

  const item = (kind: InboxItem["kind"], threadId: number, text: string, at: number) =>
    titles.has(threadId)
      ? [{ kind, botId, threadId, threadTitle: titles.get(threadId) ?? "", text: clip(text), at }]
      : []

  const cards = storage.sql
    .exec<{ thread_id: number; action: string; detail: string; at: number; payload: string }>(
      `SELECT c.thread_id, c.action, c.detail, e.at, e.payload
        FROM cards c JOIN events e ON e.seq = c.opened_seq
        WHERE c.state = 'open'`,
    )
    .toArray()
    .flatMap((row) => {
      const opened = LogEvent.safeParse(JSON.parse(row.payload))
      const card = opened.success && opened.data.type === "approval" ? opened.data : null

      // `item` builds a fresh entry, so the card is attached in place.
      return item("card", row.thread_id, cardText(row.action, row.detail), row.at).map((entry) =>
        card ? Object.assign(entry, { card: inboxCard(card) }) : entry,
      )
    })

  const limits = storage.sql
    .exec<{ thread_id: number; engine: string; resets_at: number; created_at: number }>(
      "SELECT thread_id, engine, resets_at, created_at FROM usage_limits",
    )
    .toArray()
    .flatMap((row) =>
      item(
        "limit",
        row.thread_id,
        `${row.engine} usage limit until ${new Date(row.resets_at).toISOString()}`,
        row.created_at,
      ),
    )

  const routines = storage.sql
    .exec<{ thread_id: number; name: string; paused_reason: string; last_run_at: number | null }>(
      `SELECT thread_id, name, paused_reason, last_run_at FROM routines
        WHERE paused = 1 AND paused_reason IS NOT NULL AND paused_reason NOT LIKE 'Finished:%'`,
    )
    .toArray()
    .flatMap((row) =>
      item("routine", row.thread_id, `${row.name}: ${row.paused_reason}`, row.last_run_at ?? 0),
    )

  const working = storage.sql
    .exec<{ id: number; thread_id: number; started_at: number }>(
      "SELECT id, thread_id, started_at FROM turns WHERE ended_at IS NULL",
    )
    .toArray()
    .flatMap((row) =>
      item("working", row.thread_id, "Working on a reply", row.started_at).map((entry) =>
        Object.assign(entry, { activity: turnActivity(storage, row.thread_id, row.id) }),
      ),
    )

  const busy = new Set(working.map((entry) => entry.threadId))

  const unread = storage.sql
    .exec<{ id: number; thread_id: number; text: string; at: number }>(
      `SELECT m.id, m.thread_id, m.text, e.at FROM messages m JOIN events e ON e.seq = m.last_seq
        WHERE m.role = 'assistant' AND m.status = 'done'
          AND m.id = (SELECT MAX(id) FROM messages WHERE thread_id = m.thread_id AND role = 'assistant')
          AND m.last_seq > COALESCE((SELECT seq FROM thread_seen WHERE thread_id = m.thread_id), 0)`,
    )
    .toArray()
    .flatMap((row) => {
      if (!titles.has(row.thread_id) || busy.has(row.thread_id)) return []

      const reply = isQuietInboxReply(row.text)
        ? beforeQuietReply(storage, row.thread_id, row.id)
        : row

      return reply ? item("unread", row.thread_id, reply.text, reply.at) : []
    })

  const failed = storage.sql
    .exec<{ thread_id: number; ended_at: number; payload: string | null }>(
      `SELECT t.thread_id, t.ended_at,
          (SELECT payload FROM events WHERE turn_id = t.id AND type = 'error' ORDER BY seq DESC LIMIT 1) AS payload
        FROM turns t
        WHERE t.outcome = 'error'
          AND t.id = (SELECT MAX(id) FROM turns WHERE thread_id = t.thread_id)
          AND (SELECT MAX(seq) FROM events WHERE turn_id = t.id)
            > COALESCE((SELECT seq FROM thread_seen WHERE thread_id = t.thread_id), 0)`,
    )
    .toArray()
    .flatMap((row) => item("failed", row.thread_id, errorText(row.payload), row.ended_at))

  return [...cards, ...limits, ...routines, ...working, ...unread, ...failed]
}

/** Marks a real event in this chat as seen. Never moves backwards. */
export function markSeen(storage: DurableObjectStorage, threadId: number, seq: number): void {
  storage.sql.exec(
    `INSERT INTO thread_seen (thread_id, seq)
      SELECT thread_id, seq FROM events WHERE thread_id = ? AND seq = ?
      ON CONFLICT (thread_id) DO UPDATE SET seq = MAX(seq, excluded.seq)`,
    threadId,
    seq,
  )
}
