import type { InboxItem } from "@kriyabot/protocol/inbox"
import { hasKey, isString } from "@kriyabot/shared/guards"

/** What one BotAgent puts in the user's inbox, read from its own SQLite. */

const clip = (text: string, max = 160) => {
  const flat = text.replaceAll(/\s+/g, " ").trim()

  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** A finished reply that only says a check-in had nothing to report is not news. */
const QUIET_REPLY = "NOTHING"

function errorText(payload: unknown): string {
  try {
    const parsed: unknown = JSON.parse(isString(payload) ? payload : "{}")

    return hasKey(parsed, "message") && isString(parsed.message)
      ? parsed.message
      : "The reply failed"
  } catch {
    return "The reply failed"
  }
}

/** This bot's inbox items: open cards, limits, self-paused routines, running turns, unread and failed replies. */
export function inboxItems(storage: DurableObjectStorage, botId: number): InboxItem[] {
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
    .exec<{ thread_id: number; action: string; at: number }>(
      `SELECT c.thread_id, c.action, e.at FROM cards c JOIN events e ON e.seq = c.opened_seq
        WHERE c.state = 'open'`,
    )
    .toArray()
    .flatMap((row) =>
      item("card", row.thread_id, `Wants to use ${row.action.replaceAll(/_+/g, " ")}`, row.at),
    )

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
    .exec<{ thread_id: number; started_at: number }>(
      "SELECT thread_id, started_at FROM turns WHERE ended_at IS NULL",
    )
    .toArray()
    .flatMap((row) => item("working", row.thread_id, "Working on a reply", row.started_at))

  const busy = new Set(working.map((entry) => entry.threadId))

  const unread = storage.sql
    .exec<{ thread_id: number; text: string; at: number }>(
      `SELECT m.thread_id, m.text, e.at FROM messages m JOIN events e ON e.seq = m.last_seq
        WHERE m.role = 'assistant' AND m.status = 'done'
          AND m.id = (SELECT MAX(id) FROM messages WHERE thread_id = m.thread_id AND role = 'assistant')
          AND m.last_seq > COALESCE((SELECT seq FROM thread_seen WHERE thread_id = m.thread_id), 0)`,
    )
    .toArray()
    .filter((row) => !busy.has(row.thread_id) && row.text.trim() !== QUIET_REPLY)
    .flatMap((row) => item("unread", row.thread_id, row.text, row.at))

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

/** The user has read a chat up to `seq`. Never moves backwards. */
export function markSeen(storage: DurableObjectStorage, threadId: number, seq: number): void {
  storage.sql.exec(
    `INSERT INTO thread_seen (thread_id, seq) VALUES (?, ?)
      ON CONFLICT (thread_id) DO UPDATE SET seq = MAX(seq, excluded.seq)`,
    threadId,
    seq,
  )
}
