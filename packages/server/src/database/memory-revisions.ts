import { z } from "zod"

/**
 * Memory history: every change to a memory file as an immutable snapshot. The same table lives in
 * the BotAgent (its own files) and the UserHub (USER.md); each stays the only owner of its rows.
 * `body` NULL records a deletion; `source` is JSON `{ botId, threadId, turnId }` for bot writes.
 */
export const MEMORY_REVISIONS_DDL = `CREATE TABLE memory_revisions (
  id INTEGER PRIMARY KEY, path TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT,
  at INTEGER NOT NULL, actor TEXT NOT NULL, source TEXT, restored_from INTEGER,
  UNIQUE (path, revision)
)`

/** One row of `memory_revisions`. */
export const MemoryRevisionRow = z.object({
  id: z.int(),
  path: z.string(),
  revision: z.int(),
  body: z.string().nullable(),
  at: z.int(),
  actor: z.string(),
  source: z.string().nullable(),
  restored_from: z.int().nullable(),
})

export type MemoryRevisionRow = z.infer<typeof MemoryRevisionRow>
