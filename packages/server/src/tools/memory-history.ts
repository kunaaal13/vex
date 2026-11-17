import {
  type MemoryAuthor,
  type MemoryRevision,
  MemorySource,
} from "@vex/core/protocol/memory-history"
import { redactSecrets } from "@vex/core/tools/memory-rules"

import { MemoryRevisionRow } from "../database/memory-revisions"

/** How many revisions a history read returns, newest first. */
export const MEMORY_HISTORY_LIMIT = 100

/** Writes that come from no person or chat (migrations, maintenance). */
export const SYSTEM_AUTHOR: MemoryAuthor = { actor: "system", source: null, restoredFrom: null }

/** A user's own edit from a settings page. */
export const USER_AUTHOR: MemoryAuthor = { actor: "user", source: null, restoredFrom: null }

/** A bot's write during one of its turns. */
export function botAuthor(source: MemorySource): MemoryAuthor {
  return { actor: `bot:${source.botId}`, source, restoredFrom: null }
}

function parseSource(json: string | null): MemorySource | null {
  if (json === null) return null

  try {
    return MemorySource.safeParse(JSON.parse(json)).data ?? null
  } catch {
    return null
  }
}

function toRevision(row: MemoryRevisionRow): MemoryRevision {
  return {
    id: row.id,
    path: row.path,
    revision: row.revision,
    body: row.body,
    at: row.at,
    actor: row.actor,
    source: parseSource(row.source),
    restoredFrom: row.restored_from,
  }
}

/** The newest revision number of a file's history; 0 before its first recorded change. */
export function memoryHead(storage: DurableObjectStorage, path: string): number {
  const [row] = storage.sql
    .exec<{ head: number | null }>(
      "SELECT MAX(revision) AS head FROM memory_revisions WHERE path = ?",
      path,
    )
    .toArray()

  return row?.head ?? 0
}

/**
 * Records a change to `path`: `body` is the new content, null for a deletion. A file written before
 * history existed first gets its current content (`before`) as revision 1, so the change can be
 * undone. Secrets are redacted. Run it in the same transaction as the write it records.
 */
export function recordMemoryRevision(
  storage: DurableObjectStorage,
  path: string,
  before: string | null,
  body: string | null,
  now: number,
  author: MemoryAuthor,
): number {
  let revision = memoryHead(storage, path)

  if (revision === 0 && before !== null) {
    revision = 1
    storage.sql.exec(
      "INSERT INTO memory_revisions (path, revision, body, at, actor) VALUES (?, 1, ?, ?, 'earlier')",
      path,
      redactSecrets(before),
      now,
    )
  }

  revision += 1
  storage.sql.exec(
    `INSERT INTO memory_revisions (path, revision, body, at, actor, source, restored_from)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
    path,
    revision,
    body === null ? null : redactSecrets(body),
    now,
    author.actor,
    author.source ? JSON.stringify(author.source) : null,
    author.restoredFrom,
  )

  return revision
}

/** One file's revisions (or every file's when `path` is null), newest first. */
export function memoryRevisions(
  storage: DurableObjectStorage,
  path: string | null,
): MemoryRevision[] {
  const rows =
    path === null
      ? storage.sql
          .exec("SELECT * FROM memory_revisions ORDER BY id DESC LIMIT ?", MEMORY_HISTORY_LIMIT)
          .toArray()
      : storage.sql
          .exec(
            "SELECT * FROM memory_revisions WHERE path = ? ORDER BY id DESC LIMIT ?",
            path,
            MEMORY_HISTORY_LIMIT,
          )
          .toArray()

  return MemoryRevisionRow.array().parse(rows).map(toRevision)
}

/**
 * The revision to restore, once the file's history still ends at `expectedRevision`; otherwise
 * someone changed it meanwhile and the restore must not run.
 */
export function restoreTarget(
  storage: DurableObjectStorage,
  id: number,
  expectedRevision: number,
): MemoryRevision {
  const [row] = storage.sql.exec("SELECT * FROM memory_revisions WHERE id = ?", id).toArray()

  if (!row) throw new Error("That memory version no longer exists.")

  const target = toRevision(MemoryRevisionRow.parse(row))

  if (memoryHead(storage, target.path) !== expectedRevision) {
    throw new Error("This memory changed since you opened its history. Reopen it and try again.")
  }

  return target
}
