import { isUndefined } from "@vex/core/shared/guards"

/** How long a crash counts against the reload budget. */
export const CRASH_WINDOW_MS = 5 * 60_000

/** The wait before each automatic reload in a crash window; past the last one, the user decides. */
export const RELOAD_DELAYS_MS = [500, 2000, 5000] as const

/** What to do after the page's process went away. */
export type RecoveryStep =
  /** The page closed on purpose (the window is closing): nothing to recover. */
  | { kind: "ignore" }
  /** Reload the page after `delayMs`; `crashes` is the history to keep for the next crash. */
  | { kind: "reload"; delayMs: number; crashes: number[] }
  /** Too many crashes in a row: ask the user to reload or quit. */
  | { kind: "ask"; crashes: number[] }

/**
 * Decides how to recover from the page's process going away (`render-process-gone`): reload with
 * a growing wait, up to three times in five minutes, then ask. `crashes` are the times of earlier
 * crashes; older ones fall out of the window.
 */
export function recoveryStep(input: {
  reason: string
  crashes: readonly number[]
  now: number
}): RecoveryStep {
  const { reason, now } = input

  if (reason === "clean-exit") return { kind: "ignore" }

  const recent = input.crashes.filter((time) => now - time < CRASH_WINDOW_MS)
  const delayMs = RELOAD_DELAYS_MS[recent.length]

  recent.push(now)

  if (isUndefined(delayMs)) return { kind: "ask", crashes: recent }

  return { kind: "reload", delayMs, crashes: recent }
}
