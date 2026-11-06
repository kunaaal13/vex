import { errorMessage } from "@kriyabot/shared/errors"
import { hasKey, isNonEmptyString, isString } from "@kriyabot/shared/guards"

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

      const rev = writeMemory(storage, path, content, now)

      return { ok: true, output: `Saved ${path} (revision ${rev})` }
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
