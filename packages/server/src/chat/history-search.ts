import { isString } from "@vex/core/shared/guards"
import { z } from "zod"

/** Matches one search returns, newest first. */
export const HISTORY_SEARCH_LIMIT = 10

/** Characters of a message a search hit quotes, and a read shows. */
const SEARCH_QUOTE = 1200

const READ_QUOTE = 4000

/** Messages a read shows before and after the one asked for. */
const READ_AROUND = 3

/** A `history_search` call's arguments. */
export const HistorySearchInput = z.object({
  query: z.string().trim().min(2).max(200),
  threadId: z.int().positive().optional(),
  before: z.int().positive().optional(),
})

export type HistorySearchInput = z.infer<typeof HistorySearchInput>

/** A `history_read` call's arguments. */
export const HistoryReadInput = z.object({ seq: z.int().positive() })

export type HistoryReadInput = z.infer<typeof HistoryReadInput>

const HistoryRow = z.object({
  thread_id: z.int(),
  turn_id: z.int(),
  first_seq: z.int(),
  role: z.string(),
  text: z.string(),
  title: z.string().nullable(),
})

type HistoryRow = z.infer<typeof HistoryRow>

/** Finished messages of finished turns, with their chat's title: what the history tools see. */
const SETTLED = `SELECT m.thread_id, m.turn_id, m.first_seq, m.role, m.text, t.title
  FROM messages m JOIN threads t ON t.id = m.thread_id JOIN turns r ON r.id = m.turn_id
  WHERE m.status = 'done' AND r.ended_at IS NOT NULL`

function hit(row: HistoryRow, max: number) {
  return {
    seq: row.first_seq,
    threadId: row.thread_id,
    chat: row.title ?? "Untitled chat",
    turnId: row.turn_id,
    role: row.role,
    text: row.text.length > max ? `${row.text.slice(0, max)}…` : row.text,
  }
}

/**
 * `history_search`: messages whose text contains the query (case-insensitive), newest first, as
 * JSON for the model; `nextBefore` pages to older ones.
 */
export function searchHistory(
  storage: DurableObjectStorage,
  { query, threadId, before }: HistorySearchInput,
): string {
  const rows = storage.sql
    .exec(
      `${SETTLED} AND instr(lower(m.text), lower(?)) > 0
        AND (? IS NULL OR m.thread_id = ?) AND (? IS NULL OR m.first_seq < ?)
        ORDER BY m.first_seq DESC LIMIT ?`,
      query,
      threadId ?? null,
      threadId ?? null,
      before ?? null,
      before ?? null,
      HISTORY_SEARCH_LIMIT,
    )
    .toArray()

  const hits = HistoryRow.array().parse(rows)
  const last = hits.at(-1)

  return JSON.stringify({
    matches: hits.map((row) => hit(row, SEARCH_QUOTE)),
    nextBefore: hits.length === HISTORY_SEARCH_LIMIT && last ? last.first_seq : null,
  })
}

/** `history_read`: the message at `seq` and up to three messages either side in its chat, as JSON. */
export function readHistory(storage: DurableObjectStorage, { seq }: HistoryReadInput): string {
  const [target] = storage.sql
    .exec(`${SETTLED} AND m.first_seq = ?`, seq)
    .toArray()
    .map((row) => HistoryRow.parse(row))

  if (!target) throw new Error(`No finished message with seq ${seq}. Search again for its seq.`)

  const around = (direction: "<" | ">") =>
    storage.sql
      .exec(
        `${SETTLED} AND m.thread_id = ? AND m.first_seq ${direction} ?
          ORDER BY m.first_seq ${direction === "<" ? "DESC" : "ASC"} LIMIT ?`,
        target.thread_id,
        seq,
        READ_AROUND,
      )
      .toArray()

  const rows = HistoryRow.array().parse([...around("<").toReversed(), target, ...around(">")])

  return JSON.stringify({
    chat: isString(target.title) ? target.title : "Untitled chat",
    messages: rows.map((row) => hit(row, READ_QUOTE)),
  })
}
