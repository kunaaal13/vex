import { useCallback, useState } from "react"
import type { z } from "zod"

import { readWithLegacy } from "../lib/legacy-keys"

/** Reads a stored value; anything missing, unreadable or of the wrong shape gives `fallback`. */
function read<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    const raw = readWithLegacy(key, window.localStorage)

    return raw === null ? fallback : (schema.safeParse(JSON.parse(raw)).data ?? fallback)
  } catch {
    return fallback
  }
}

/**
 * State kept in this browser's localStorage under `key`, checked with `schema` on the way in: a
 * per-device convenience (a remembered tab, a collapsed panel), never data that must persist.
 * Storage that is blocked or full is ignored, and the state still works for the session.
 */
export function useStoredState<T>(
  key: string,
  schema: z.ZodType<T>,
  fallback: T,
): [T, (next: T) => void] {
  const [value, setValue] = useState(() => read(key, schema, fallback))

  const update = useCallback(
    (next: T) => {
      setValue(next)

      try {
        window.localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // Storage blocked or full: keep the value for this session only.
      }
    },
    [key],
  )

  return [value, update]
}
