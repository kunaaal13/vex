import type { RoutineOutcome } from "@kriyabot/protocol/routines"

import { isQuietReply } from "./watch"

/** Routine hygiene, as rules the BotAgent applies around each run. Pure. */

/** A routine pauses itself after this many failed runs in a row. */
export const MAX_FAILURES = 3

/** A run this late (the object was asleep or down) is skipped, not fired in a burst. */
export const MISFIRE_GRACE_MS = 30 * 60_000

/** The line a bot ends its reply with when the routine's stop condition is met. */
export const STOP_MARKER = "ROUTINE_DONE"

/** What a routine with a stop condition adds to its prompt. */
export function stopWhenNote(stopWhen: string): string {
  return `[Stop condition set by the user: ${stopWhen}]\nIf it is now met, end your reply with ${STOP_MARKER} on its own line; this routine then stops.`
}

/** Whether a reply says the stop condition is met. */
export function isStopReply(reply: string): boolean {
  return reply.split("\n").some((line) => line.trim() === STOP_MARKER)
}

/** How a run ended, from whether it failed and what it said. */
export function runOutcome(run: {
  failed: boolean
  reply: string | null
  blocked?: boolean
}): RoutineOutcome {
  if (run.failed) return "failed"

  if (run.reply === null) return "skipped"

  if (run.blocked) return "blocked"

  return isQuietReply(run.reply) ? "quiet" : "messaged"
}
