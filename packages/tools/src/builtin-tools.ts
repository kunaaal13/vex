import { errorMessage } from "@kriyabot/shared/errors"
import { hasKey, isNonEmptyString, isString } from "@kriyabot/shared/guards"

import { MEMORY_FILE } from "./builtin-catalog"
import {
  appendArchive,
  ARCHIVE_FILE,
  fitBudget,
  noteLine,
  redactSecrets,
  strikeEntry,
} from "./memory-rules"
import {
  isMemoryPath,
  listMemory,
  MEMORY_FILE_LIMIT,
  readMemory,
  writeMemory,
} from "./memory-store"
import { webFetch } from "./web-fetch"

export interface BuiltinOutcome {
  ok: boolean
  output: string
}

const stringArg = (input: unknown, key: string): string | null =>
  hasKey(input, key) && isString(input[key]) ? input[key] : null

/**
 * Writes a memory file the disciplined way: secrets redacted, and MEMORY.md kept within budget by
 * moving struck, expired and oldest entries to the archive. Returns the new revision and how many
 * entries moved.
 */
export function saveMemory(
  storage: DurableObjectStorage,
  path: string,
  content: string,
  now: number,
): { rev: number; archived: number } {
  const clean = redactSecrets(content)

  if (path !== MEMORY_FILE) return { rev: writeMemory(storage, path, clean, now), archived: 0 }

  const { body, archived } = fitBudget(clean, now)

  if (archived.length > 0) {
    const archive = readMemory(storage, ARCHIVE_FILE)?.body ?? null

    writeMemory(
      storage,
      ARCHIVE_FILE,
      appendArchive(archive, archived, now).slice(-MEMORY_FILE_LIMIT),
      now,
    )
  }

  return { rev: writeMemory(storage, path, body, now), archived: archived.length }
}

const archivedNote = (count: number) =>
  count > 0 ? `; moved ${count} old entries to ${ARCHIVE_FILE}` : ""

/** Runs one built-in tool inside the BotAgent. Failures come back as `ok: false` text for the model. */
export async function runBuiltin(
  storage: DurableObjectStorage,
  name: string,
  input: unknown,
  now: number,
): Promise<BuiltinOutcome> {
  switch (name) {
    case "memory_read": {
      const path = stringArg(input, "path")

      if (!path) {
        const files = listMemory(storage)

        return { ok: true, output: files.length ? files.join("\n") : "No memory files yet." }
      }

      const file = isMemoryPath(path) ? readMemory(storage, path) : null

      return file
        ? { ok: true, output: file.body }
        : { ok: false, output: `No memory file ${path}` }
    }

    case "memory_write": {
      const path = stringArg(input, "path")

      const content = stringArg(input, "content")

      if (!path || !isMemoryPath(path))
        return { ok: false, output: "Use a relative .md path, e.g. MEMORY.md" }

      if (content === null) return { ok: false, output: "content is required" }

      if (content.length > MEMORY_FILE_LIMIT) {
        return {
          ok: false,
          output: `Too long: keep memory files under ${MEMORY_FILE_LIMIT} characters`,
        }
      }

      const saved = saveMemory(storage, path, content, now)

      return {
        ok: true,
        output: `Saved ${path} (revision ${saved.rev})${archivedNote(saved.archived)}`,
      }
    }

    case "memory_note": {
      const text = stringArg(input, "text")

      if (!isNonEmptyString(text?.trim())) return { ok: false, output: "text is required" }

      const current = readMemory(storage, MEMORY_FILE)?.body.trimEnd() ?? ""

      const line = noteLine(text, now, stringArg(input, "until"))

      const saved = saveMemory(storage, MEMORY_FILE, current ? `${current}\n${line}` : line, now)

      return { ok: true, output: `Noted in ${MEMORY_FILE}: ${line}${archivedNote(saved.archived)}` }
    }

    case "memory_forget": {
      const match = stringArg(input, "match") ?? ""

      const current = readMemory(storage, MEMORY_FILE)?.body ?? ""

      const struck = strikeEntry(current, match, now)

      if (!struck.hit)
        return { ok: false, output: `No entry in ${MEMORY_FILE} contains "${match}"` }

      saveMemory(storage, MEMORY_FILE, struck.body, now)

      return { ok: true, output: `Struck through: ${struck.hit}` }
    }

    case "web_fetch": {
      const url = stringArg(input, "url")

      if (!isNonEmptyString(url)) return { ok: false, output: "url is required" }

      try {
        return { ok: true, output: await webFetch(url) }
      } catch (error) {
        return { ok: false, output: errorMessage(error, "The fetch failed") }
      }
    }

    default: {
      return { ok: false, output: `No built-in tool named ${name}` }
    }
  }
}
