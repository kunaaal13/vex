import type { MemoryAuthor } from "@vex/core/protocol/memory-history"
import { MemoryRow } from "@vex/server/database/bot-agent"

import { recordMemoryRevision } from "./memory-history"

/** The largest memory file a bot may write. */
export const MEMORY_FILE_LIMIT = 20_000

/** A safe relative path: segments of word characters, dots and dashes, ending in `.md`. */
const MEMORY_PATH = /^(?:[\w.-]+\/)*[\w.-]+\.md$/

export function isMemoryPath(path: string): boolean {
  return path.length <= 120 && MEMORY_PATH.test(path) && !path.split("/").includes("..")
}

export function readMemory(storage: DurableObjectStorage, path: string): MemoryRow | null {
  const [row] = storage.sql.exec("SELECT * FROM memory WHERE path = ?", path).toArray()

  return row ? MemoryRow.parse(row) : null
}

export function listMemory(storage: DurableObjectStorage): string[] {
  return storage.sql
    .exec<{ path: string }>("SELECT path FROM memory ORDER BY path")
    .toArray()
    .map((row) => row.path)
}

/** Replaces a memory file, bumping its revision and recording who changed it in its history. */
export function writeMemory(
  storage: DurableObjectStorage,
  path: string,
  body: string,
  now: number,
  author: MemoryAuthor,
): number {
  return storage.transactionSync(() => {
    recordMemoryRevision(storage, path, readMemory(storage, path)?.body ?? null, body, now, author)

    return storage.sql
      .exec<{ rev: number }>(
        `INSERT INTO memory (path, body, rev, updated_at) VALUES (?, ?, 1, ?)
          ON CONFLICT (path) DO UPDATE SET body = excluded.body, rev = memory.rev + 1, updated_at = excluded.updated_at
          RETURNING rev`,
        path,
        body,
        now,
      )
      .one().rev
  })
}

/** The bot's memory files with their size and last change, for the memory page. */
export function listMemoryFiles(
  storage: DurableObjectStorage,
): { path: string; size: number; updatedAt: number; rev: number }[] {
  return storage.sql
    .exec<{ path: string; size: number; updated_at: number; rev: number }>(
      "SELECT path, length(body) AS size, updated_at, rev FROM memory ORDER BY path",
    )
    .toArray()
    .map((row) => ({ path: row.path, size: row.size, updatedAt: row.updated_at, rev: row.rev }))
}

/** Deletes a memory file, recording the deletion in its history; a missing file is a no-op. */
export function deleteMemory(
  storage: DurableObjectStorage,
  path: string,
  now: number,
  author: MemoryAuthor,
): void {
  storage.transactionSync(() => {
    const before = readMemory(storage, path)

    if (!before) return

    recordMemoryRevision(storage, path, before.body, null, now, author)
    storage.sql.exec("DELETE FROM memory WHERE path = ?", path)
  })
}
