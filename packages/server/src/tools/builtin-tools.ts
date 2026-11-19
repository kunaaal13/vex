import { MEMORY_FILE } from "@vex/core/memory/files"
import type { MemoryAuthor } from "@vex/core/memory/history-schema"
import { ARCHIVE_FILE, noteLine, redactSecrets, strikeEntry } from "@vex/core/memory/rules"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isArray, isNonEmptyString, isObject, isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"

import { saveMemory } from "../memory/commit"
import { formatMemoryHits, searchMemory } from "../memory/search"
import { stagedPaths, stageMemory, turnMemory } from "../memory/stage"
import { isMemoryPath, listMemory, MEMORY_FILE_LIMIT } from "../memory/store"
import { findReported, markReported } from "./reported-store"
import { checkUrls, formatUrlChecks, webFetch, webSearch, type WebKeys } from "./web-fetch"

export interface BuiltinOutcome {
  ok: boolean
  output: string
}

const stringArg = (input: JsonValue, key: string): string | null =>
  hasKey(input, key) && isString(input[key]) ? input[key] : null

const archivedNote = (count: number) =>
  count > 0 ? `; moved ${count} old entries to ${ARCHIVE_FILE}` : ""

/**
 * Writes a memory file for a tool: staged for `stageTurn` (kept when the turn finishes), or saved
 * at once without one. Returns the note the tool reports.
 */
function writeForTool(
  storage: DurableObjectStorage,
  stageTurn: number | null,
  path: string,
  content: string,
  now: number,
  author: MemoryAuthor,
): string {
  if (stageTurn !== null) {
    stageMemory(storage, stageTurn, path, content, now)

    return "kept when this turn finishes"
  }

  const saved = saveMemory(storage, path, content, now, author)

  return `revision ${saved.rev}${archivedNote(saved.archived)}`
}

/**
 * Runs one built-in tool inside the BotAgent. Failures come back as `ok: false` text for the model.
 * `author` (the bot and its turn) goes into the memory history of any file the tool changes. With
 * `stageTurn`, memory writes wait for that turn to finish (`commitStagedMemory`).
 */
export async function runBuiltin(
  storage: DurableObjectStorage,
  name: string,
  input: JsonValue,
  now: number,
  author: MemoryAuthor,
  stageTurn: number | null = null,
  webKeys: WebKeys = {},
): Promise<BuiltinOutcome> {
  switch (name) {
    case "memory_read": {
      const path = stringArg(input, "path")

      if (!path) {
        const files = [...new Set([...listMemory(storage), ...stagedPaths(storage, stageTurn)])]

        return {
          ok: true,
          output: files.length ? files.toSorted().join("\n") : "No memory files yet.",
        }
      }

      const body = isMemoryPath(path) ? turnMemory(storage, stageTurn, path) : null

      return body === null
        ? { ok: false, output: `No memory file ${path}` }
        : { ok: true, output: body }
    }

    case "memory_search": {
      const query = stringArg(input, "query")?.trim() ?? ""

      if (query.length < 2) return { ok: false, output: "query is required" }

      return { ok: true, output: formatMemoryHits(query, searchMemory(storage, query)) }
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

      const note = writeForTool(storage, stageTurn, path, content, now, author)

      return { ok: true, output: `Saved ${path} (${note})` }
    }

    case "memory_note": {
      const text = stringArg(input, "text")

      if (!isNonEmptyString(text?.trim())) return { ok: false, output: "text is required" }

      const current = turnMemory(storage, stageTurn, MEMORY_FILE)?.trimEnd() ?? ""
      const line = noteLine(text, now, stringArg(input, "until"))
      const body = current ? `${current}\n${line}` : line
      const note = writeForTool(storage, stageTurn, MEMORY_FILE, body, now, author)

      return { ok: true, output: `Noted in ${MEMORY_FILE}: ${line} (${note})` }
    }

    case "memory_forget": {
      const match = stringArg(input, "match") ?? ""
      const current = turnMemory(storage, stageTurn, MEMORY_FILE) ?? ""
      const struck = strikeEntry(current, match, now)

      if (!struck.hit)
        return { ok: false, output: `No entry in ${MEMORY_FILE} contains "${match}"` }

      writeForTool(storage, stageTurn, MEMORY_FILE, struck.body, now, author)

      return { ok: true, output: `Struck through: ${struck.hit}` }
    }

    case "web_search": {
      const query = stringArg(input, "query")?.trim()

      if (!query) return { ok: false, output: "query is required" }

      try {
        const includeDomains =
          hasKey(input, "include_domains") && isArray(input.include_domains)
            ? input.include_domains.filter(isString).slice(0, 10)
            : []
        const excludeDomains =
          hasKey(input, "exclude_domains") && isArray(input.exclude_domains)
            ? input.exclude_domains.filter(isString).slice(0, 10)
            : []

        return {
          ok: true,
          output: await webSearch(query, webKeys, { includeDomains, excludeDomains }),
        }
      } catch (error) {
        return { ok: false, output: errorMessage(error, "The search failed") }
      }
    }

    case "web_fetch": {
      const url = stringArg(input, "url")

      if (!isNonEmptyString(url)) return { ok: false, output: "url is required" }

      try {
        return { ok: true, output: await webFetch(url, webKeys) }
      } catch (error) {
        return { ok: false, output: errorMessage(error, "The fetch failed") }
      }
    }

    case "url_check": {
      const urls = hasKey(input, "urls") && isArray(input.urls) ? input.urls.filter(isString) : []

      if (urls.length === 0) return { ok: false, output: "urls is required" }

      return { ok: true, output: formatUrlChecks(await checkUrls(urls)) }
    }

    case "was_reported": {
      const keys = isObject(input) && isArray(input.keys) ? input.keys.filter(isString) : []

      if (keys.length === 0) return { ok: false, output: "keys is required" }

      const found = findReported(storage, keys.slice(0, 50))

      const lines = found.map(
        (row) =>
          `${row.key}: reported ${new Date(row.at).toISOString().slice(0, 10)}: ${row.summary}`,
      )

      return {
        ok: true,
        output: lines.length > 0 ? lines.join("\n") : "None of these were reported.",
      }
    }

    case "mark_reported": {
      const key = stringArg(input, "key")?.trim().slice(0, 300)
      const summary = stringArg(input, "summary")?.trim().slice(0, 300)

      if (!key || !summary) return { ok: false, output: "key and summary are required" }

      markReported(storage, key, redactSecrets(summary), now)

      return { ok: true, output: `Recorded ${key} as reported.` }
    }

    default: {
      return { ok: false, output: `No built-in tool named ${name}` }
    }
  }
}
