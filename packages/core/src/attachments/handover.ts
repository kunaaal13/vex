/**
 * Files one bot hands another with `message_bot`: picked by name from the files of the asking
 * chat (the user's attachments and what the bot shared with `file_create`). The other bot gets the
 * same stored files, never a path in the sender's folder. Pure.
 */

import type { AttachmentRef } from "@vex/core/protocol/attachments"

import { formatBytes } from "./kinds"

/** Files one `message_bot` call may carry. */
export const HANDOVER_FILES_MAX = 10

/** Bytes one `message_bot` call may carry in all. */
export const HANDOVER_BYTES_MAX = 5 * 1024 * 1024

/** A wanted name, compared loosely: a path's last part, without case. */
function nameKey(value: string): string {
  return (value.split(/[\\/]/).at(-1) ?? value).trim().toLowerCase()
}

/**
 * The files named in `wanted`, from `available` (oldest first; for a repeated name the newest
 * wins), or what is wrong in words the bot can act on.
 */
export function pickHandoverFiles(
  available: readonly AttachmentRef[],
  wanted: readonly string[],
): { files: AttachmentRef[] } | { error: string } {
  if (wanted.length === 0) return { files: [] }

  if (wanted.length > HANDOVER_FILES_MAX) {
    return { error: `Hand over at most ${HANDOVER_FILES_MAX} files at once.` }
  }

  const byName = new Map(available.map((ref) => [nameKey(ref.name), ref]))
  const files: AttachmentRef[] = []

  for (const name of wanted) {
    const ref = byName.get(nameKey(name))

    if (!ref) {
      const names = [...new Set(available.map((file) => file.name))].slice(-20)

      return {
        error: names.length
          ? `No file named "${name}" in this chat. Files here: ${names.join(", ")}. To hand over a file from your folder, share it with file_create first.`
          : `This chat has no files. To hand over a file, share it with file_create first, then name it.`,
      }
    }

    if (!files.some((file) => file.id === ref.id)) files.push(ref)
  }

  const total = files.reduce((sum, file) => sum + file.size, 0)

  if (total > HANDOVER_BYTES_MAX) {
    return {
      error: `These files come to ${formatBytes(total)}; hand over at most ${formatBytes(HANDOVER_BYTES_MAX)} at once.`,
    }
  }

  return { files }
}
