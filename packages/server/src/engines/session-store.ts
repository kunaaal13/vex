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

/** Stores the instructions hash last sent to a chat's CLI session. */
export function setPersonaHash(storage: DurableObjectStorage, threadId: number, hash: string) {
  storage.sql.exec("UPDATE threads SET persona_hash = ? WHERE id = ?", hash, threadId)
}
