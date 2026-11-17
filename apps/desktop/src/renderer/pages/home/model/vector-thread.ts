import type { ThreadSummary } from "@vex/core/protocol/bot-socket"

/** Keep the selected main chat while it exists; never select a side chat for the Home composer. */
export function vectorThread(
  threads: readonly ThreadSummary[],
  selectedId: number | null,
): ThreadSummary | null {
  return (
    threads.find((thread) => thread.id === selectedId && !thread.side) ??
    threads.find((thread) => !thread.side) ??
    null
  )
}
