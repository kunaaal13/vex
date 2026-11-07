import { useSyncExternalStore } from "react"

import type { BjorkTone } from "@/shared/lib/handoff-beam/palette"
import { readTone, subscribeTone } from "@/shared/lib/handoff-beam/tone"

/** The tone to draw in: `tone` when given, else the live theme (dark on the server). */
export function useBjorkTone(tone?: BjorkTone): BjorkTone {
  const live = useSyncExternalStore(subscribeTone, readTone, () => "dark" as const)

  return tone ?? live
}
