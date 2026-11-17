/** Findings a bot already reported (`mark_reported`), kept per bot in its `reported` table. */

import type { Reported } from "@vex/core/tools/reported"

/** Rows kept per bot; the oldest go first. */
export const REPORTED_LIMIT = 500

/** Entries a routine or check-in prompt lists, newest first. */
export const REPORTED_IN_PROMPT = 20

/** Records (or refreshes) a reported finding under `key`, keeping the newest `REPORTED_LIMIT`. */
export function markReported(
  storage: DurableObjectStorage,
  key: string,
  summary: string,
  now: number,
): void {
  storage.sql.exec(
    `INSERT INTO reported (key, summary, at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET summary = excluded.summary, at = excluded.at`,
    key,
    summary,
    now,
  )
  storage.sql.exec(
    "DELETE FROM reported WHERE key NOT IN (SELECT key FROM reported ORDER BY at DESC LIMIT ?)",
    REPORTED_LIMIT,
  )
}

/** Which of `keys` were reported, with when and what was said. */
export function findReported(storage: DurableObjectStorage, keys: readonly string[]): Reported[] {
  return keys.flatMap((key) =>
    storage.sql
      .exec<{ key: string; summary: string; at: number }>(
        "SELECT key, summary, at FROM reported WHERE key = ?",
        key,
      )
      .toArray(),
  )
}

/** The newest reported findings, for routine and check-in prompts. */
export function recentReported(
  storage: DurableObjectStorage,
  limit = REPORTED_IN_PROMPT,
): Reported[] {
  return storage.sql
    .exec<{ key: string; summary: string; at: number }>(
      "SELECT key, summary, at FROM reported ORDER BY at DESC LIMIT ?",
      limit,
    )
    .toArray()
}
