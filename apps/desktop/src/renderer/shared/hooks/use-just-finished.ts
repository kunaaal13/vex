import { useState } from "react"

import { useOnChange } from "./use-on-change"
import { useTimeout } from "./use-timeout"

/** How long a finished turn counts as just finished. */
const CHEER_MS = 2500

/**
 * True for `ms` after `busy` turns false with `ok`, so a face can cheer once; else false. A new
 * turn or a failed one ends it at once.
 */
export function useJustFinished(busy: boolean, ok: boolean, ms = CHEER_MS): boolean {
  const [cheering, setCheering] = useState(false)

  useOnChange(busy, (next) => setCheering(!next && ok))
  useTimeout(() => setCheering(false), cheering ? ms : null)

  return cheering
}
