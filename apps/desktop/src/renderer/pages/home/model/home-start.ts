import type { Bot } from "@vex/core/bots/schema"

/** What Home's start area shows: one of these, never two. */
export type HomeStart =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "first-bot" }
  | { kind: "no-vector" }
  | { kind: "composer"; vector: Bot }

/**
 * Home's start area for the bots read. A failed read is never an invitation, and an invitation is
 * never a failure: a cached list under a failed read is not shown as current, while a cached
 * Vector keeps the composer working.
 */
export function homeStart(bots: readonly Bot[] | undefined, failed: boolean): HomeStart {
  const vector = bots?.find((bot) => bot.kind === "vector") ?? null

  if (vector) return { kind: "composer", vector }

  if (failed) return { kind: "failed" }

  if (!bots) return { kind: "loading" }

  return bots.length === 0 ? { kind: "first-bot" } : { kind: "no-vector" }
}
