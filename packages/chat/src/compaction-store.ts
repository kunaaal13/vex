/**
 * A chat's compaction in the BotAgent's SQLite (`thread_compaction`): its current summary and the
 * message seq it covers, the context size at that time and failures in a row.
 */

import { isNumber } from "@kriyabot/shared/guards"

export interface ThreadCompaction {
  summary: string | null
  throughSeq: number
  compactedAt: number | null
  failures: number
}

export function compactionOf(storage: DurableObjectStorage, threadId: number): ThreadCompaction {
  const [row] = storage.sql
    .exec<{
      summary: string | null
      through_seq: number
      compacted_tokens: number | null
      failures: number
    }>(
      "SELECT summary, through_seq, compacted_tokens, failures FROM thread_compaction WHERE thread_id = ?",
      threadId,
    )
    .toArray()

  return row
    ? {
        summary: row.summary,
        throughSeq: row.through_seq,
        compactedAt: row.compacted_tokens,
        failures: row.failures,
      }
    : { summary: null, throughSeq: 0, compactedAt: null, failures: 0 }
}

/** Saves a new summary covering messages through `throughSeq`; failures start over. */
export function saveCompaction(
  storage: DurableObjectStorage,
  threadId: number,
  input: { summary: string; throughSeq: number; contextTokens: number; now: number },
): void {
  storage.sql.exec(
    `INSERT INTO thread_compaction (thread_id, summary, through_seq, compacted_tokens, failures, at)
      VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT (thread_id) DO UPDATE SET summary = excluded.summary,
        through_seq = excluded.through_seq, compacted_tokens = excluded.compacted_tokens,
        failures = 0, at = excluded.at`,
    threadId,
    input.summary,
    input.throughSeq,
    input.contextTokens,
    input.now,
  )
}

/** Counts a failed compaction; returns the failures in a row. */
export function failCompaction(
  storage: DurableObjectStorage,
  threadId: number,
  now: number,
): number {
  return storage.sql
    .exec<{ failures: number }>(
      `INSERT INTO thread_compaction (thread_id, summary, through_seq, compacted_tokens, failures, at)
        VALUES (?, NULL, 0, NULL, 1, ?)
        ON CONFLICT (thread_id) DO UPDATE SET failures = failures + 1, at = excluded.at
        RETURNING failures`,
      threadId,
      now,
    )
    .one().failures
}

/** The context size the chat's last request reported, or null before any did. */
export function lastContextTokens(storage: DurableObjectStorage, threadId: number): number | null {
  const [row] = storage.sql
    .exec<{ tokens: number | null }>(
      `SELECT json_extract(payload, '$.contextTokens') AS tokens FROM events
        WHERE thread_id = ? AND type = 'usage' AND json_extract(payload, '$.contextTokens') IS NOT NULL
        ORDER BY seq DESC LIMIT 1`,
      threadId,
    )
    .toArray()

  return isNumber(row?.tokens) ? row.tokens : null
}
