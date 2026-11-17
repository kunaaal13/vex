import { readMemory } from "./memory-store"

/**
 * A turn's memory writes, held until the turn ends (`memory_staged`): a finished turn commits them,
 * a stopped or failed one drops them, so memory never keeps half of a run. Within the turn, the bot
 * reads its own staged files. Each file remembers the revision it started from; a file someone
 * else changed meanwhile is not overwritten at commit.
 */

/** One staged file: the body the turn wrote and the revision it was based on (0: new file). */
export interface StagedFile {
  path: string
  body: string
  baseRev: number
}

/** Stages a file for the turn; later writes in the same turn keep the first base revision. */
export function stageMemory(
  storage: DurableObjectStorage,
  turnId: number,
  path: string,
  body: string,
  now: number,
): void {
  storage.sql.exec(
    `INSERT INTO memory_staged (turn_id, path, body, base_rev, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (turn_id, path) DO UPDATE SET body = excluded.body, at = excluded.at`,
    turnId,
    path,
    body,
    readMemory(storage, path)?.rev ?? 0,
    now,
  )
}

/** A file as the turn sees it: its staged body, else the stored one; null when neither exists. */
export function turnMemory(storage: DurableObjectStorage, turnId: number | null, path: string) {
  if (turnId !== null) {
    const [staged] = storage.sql
      .exec<{ body: string }>(
        "SELECT body FROM memory_staged WHERE turn_id = ? AND path = ?",
        turnId,
        path,
      )
      .toArray()

    if (staged) return staged.body
  }

  return readMemory(storage, path)?.body ?? null
}

/** Paths the turn staged that are not stored yet, for listing memory mid-turn. */
export function stagedPaths(storage: DurableObjectStorage, turnId: number | null): string[] {
  if (turnId === null) return []

  return storage.sql
    .exec<{ path: string }>(
      "SELECT path FROM memory_staged WHERE turn_id = ? ORDER BY path",
      turnId,
    )
    .toArray()
    .map((row) => row.path)
}

/** Takes the turn's staged files out (oldest write first), leaving none behind. */
export function takeStaged(storage: DurableObjectStorage, turnId: number): StagedFile[] {
  return storage.transactionSync(() => {
    const rows = storage.sql
      .exec<{ path: string; body: string; base_rev: number }>(
        "SELECT path, body, base_rev FROM memory_staged WHERE turn_id = ? ORDER BY at",
        turnId,
      )
      .toArray()

    storage.sql.exec("DELETE FROM memory_staged WHERE turn_id = ?", turnId)

    return rows.map((row) => ({ path: row.path, body: row.body, baseRev: row.base_rev }))
  })
}

/** Drops staged writes: one turn's, or every turn's (after a restart, none of them finished). */
export function discardStaged(storage: DurableObjectStorage, turnId: number | null): void {
  if (turnId === null) storage.sql.exec("DELETE FROM memory_staged")
  else storage.sql.exec("DELETE FROM memory_staged WHERE turn_id = ?", turnId)
}
