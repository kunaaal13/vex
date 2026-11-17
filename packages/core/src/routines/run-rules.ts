import type { RoutineOutcome } from "@vex/core/protocol/routines"

import { isQuietReply } from "./watch"

/** Routine hygiene, as rules the BotAgent applies around each run. Pure. */

/** A routine pauses itself after this many failed runs in a row. */
export const MAX_FAILURES = 3

/** A run this late (the object was asleep or down) is skipped, not fired in a burst. */
export const MISFIRE_GRACE_MS = 30 * 60_000

/** Why a one-off routine paused itself after its run. */
export const ONCE_DONE = "Ran its one scheduled time. Edit it to a new date to run it again."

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

/** Background replies of one bot that may push a notification in `PUSH_WINDOW_MS`. */
export const DAILY_PUSH_CAP = 8

export const PUSH_WINDOW_MS = 24 * 60 * 60_000

/** Whether one more background reply may push, after `pushed` in the window. */
export function pushAllowed(pushed: number): boolean {
  return pushed < DAILY_PUSH_CAP
}

/**
 * What a routine's prompt adds once the bot has used its pushes for the day: the reply still lands
 * in the chat and Inbox, so only what matters should be said. Empty below the cap.
 */
export function pushCapNote(pushed: number): string {
  if (pushAllowed(pushed)) return ""

  return `[Notifications · information] You already notified the user ${pushed} times in the last day, the most a bot may. This reply will not push; it stays in the chat and Inbox. Say only what matters, or reply NOTHING if nothing does.`
}

/** What a routine's own turn left behind, read by its turn id. */
export interface RunFacts {
  /** The turn ended in an error. */
  failed: boolean
  /** The assistant text of that turn (empty when it said nothing). */
  reply: string
  /** At least one tool call in that turn was blocked by the bot's rules. */
  blocked: boolean
}

/**
 * How a run that took place ended. A blocked call counts only when the bot then said nothing: a
 * reply means the run still told the user something (often why it could not act), so it is
 * `messaged` or `quiet` like any other.
 */
export function runOutcome(run: RunFacts): RoutineOutcome {
  if (run.failed) return "failed"

  if (run.blocked && run.reply.trim() === "") return "blocked"

  return isQuietReply(run.reply) ? "quiet" : "messaged"
}
