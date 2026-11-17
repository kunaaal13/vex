import type { MemoryAuthor } from "@vex/core/protocol/memory-history"
import { MEMORY_FILE } from "@vex/core/tools/builtin-catalog"
import { appendArchive, ARCHIVE_FILE, fitBudget, redactSecrets } from "@vex/core/tools/memory-rules"

import { takeStaged } from "./memory-stage"
import { MEMORY_FILE_LIMIT, readMemory, writeMemory } from "./memory-store"

/** A saved memory file's new revision, and how many entries moved to the archive. */
export interface SavedMemory {
  rev: number
  archived: number
}

/**
 * Writes a memory file the disciplined way: secrets redacted, and MEMORY.md kept within budget by
 * moving struck, expired and oldest entries to the archive. Returns the new revision and how many
 * entries moved. `author` goes into the files' history.
 */
export function saveMemory(
  storage: DurableObjectStorage,
  path: string,
  content: string,
  now: number,
  author: MemoryAuthor,
): SavedMemory {
  const clean = redactSecrets(content)

  if (path !== MEMORY_FILE) {
    return { rev: writeMemory(storage, path, clean, now, author), archived: 0 }
  }

  const { body, archived } = fitBudget(clean, now)

  if (archived.length > 0) {
    const archive = readMemory(storage, ARCHIVE_FILE)?.body ?? null

    writeMemory(
      storage,
      ARCHIVE_FILE,
      appendArchive(archive, archived, now).slice(-MEMORY_FILE_LIMIT),
      now,
      author,
    )
  }

  return { rev: writeMemory(storage, path, body, now, author), archived: archived.length }
}

/** The staged memory paths a finished turn kept, and those skipped because someone changed them. */
export interface CommittedMemory {
  saved: string[]
  skipped: string[]
}

/**
 * Commits a finished turn's staged memory writes (`memory-stage`), each through `saveMemory`. A
 * file someone changed since the turn first wrote it is left as they made it. Returns the paths
 * kept and skipped.
 */
export function commitStagedMemory(
  storage: DurableObjectStorage,
  turnId: number,
  now: number,
  author: MemoryAuthor,
): CommittedMemory {
  const saved: string[] = []
  const skipped: string[] = []

  for (const file of takeStaged(storage, turnId)) {
    if ((readMemory(storage, file.path)?.rev ?? 0) !== file.baseRev) {
      skipped.push(file.path)
      continue
    }

    saveMemory(storage, file.path, file.body, now, author)
    saved.push(file.path)
  }

  return { saved, skipped }
}
