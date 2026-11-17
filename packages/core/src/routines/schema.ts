import { BotId } from "@vex/core/bots/schema"
import { z } from "zod"

import { ThreadId } from "../chat/ids"

/** "09:00": a local time of day, 24-hour. */
const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour")

/** When a routine runs, in the routine's own timezone. Data: add a kind by adding a branch. */
export const RoutineSchedule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("daily"), time: TimeOfDay }),
  z.object({ kind: z.literal("weekdays"), time: TimeOfDay }),
  /** `day`: 0 = Sunday … 6 = Saturday. */
  z.object({ kind: z.literal("weekly"), day: z.int().min(0).max(6), time: TimeOfDay }),
  z.object({ kind: z.literal("every"), hours: z.int().min(1).max(24) }),
  /** Mostly for watches: check often, run the bot only on a change. */
  z.object({ kind: z.literal("minutes"), minutes: z.int().min(5).max(55) }),
  /** `day` 1–31; a month without that day runs on its last day. */
  z.object({ kind: z.literal("monthly"), day: z.int().min(1).max(31), time: TimeOfDay }),
  /** One run on `date` (YYYY-MM-DD); the routine pauses itself afterwards. */
  z.object({
    kind: z.literal("once"),
    date: z.iso.date(),
    time: TimeOfDay,
  }),
  /**
   * Five-field cron (`minute hour day-of-month month day-of-week`), checked on save by
   * `@vex/routines/cron` (runs at least 5 minutes apart).
   */
  z.object({ kind: z.literal("cron"), expression: z.string().trim().min(9).max(120) }),
])

/** A run that was due while the bot was asleep or down: skip it, or run it once on waking. */
export const MissedRunPolicy = z.enum(["skip", "run"])

export type MissedRunPolicy = z.infer<typeof MissedRunPolicy>

/** A run that hits the engine's usage limit: run it again after the reset, or skip it. */
export const LimitPolicy = z.enum(["wait", "skip"])

export type LimitPolicy = z.infer<typeof LimitPolicy>

export type RoutineSchedule = z.infer<typeof RoutineSchedule>

/**
 * What a routine watches: a page, or a shell command run in the user's sandbox (in the bot's
 * folder). A run is skipped unless the page's text or the command's output changed since last check.
 */
export const RoutineWatch = z.union([
  z.object({ url: z.url().startsWith("http") }),
  z.object({ command: z.string().trim().min(1).max(500) }),
])

export type RoutineWatch = z.infer<typeof RoutineWatch>

/** Hours a routine stays silent, on its own clock: a run due inside them waits until `end`. */
export const QuietHours = z.object({ start: TimeOfDay, end: TimeOfDay })

export type QuietHours = z.infer<typeof QuietHours>

/** A routine as the browser sees it. Its runs land in its own chat (`threadId`). */
/** How one run ended: the bot said something, said nothing worth a push, failed, or did not run. */
export const RoutineOutcome = z.enum([
  "messaged",
  "quiet",
  "failed",
  "skipped",
  "unchanged",
  "baseline",
  "blocked",
  "watch_failed",
])

export type RoutineOutcome = z.infer<typeof RoutineOutcome>

export const RoutineRun = z.object({
  at: z.int(),
  outcome: RoutineOutcome,
  note: z.string().nullable(),
})

export type RoutineRun = z.infer<typeof RoutineRun>

export const Routine = z.object({
  id: z.int(),
  botId: BotId,
  name: z.string(),
  prompt: z.string(),
  schedule: RoutineSchedule,
  /** IANA timezone the schedule is read in, e.g. "Asia/Kolkata". */
  timezone: z.string(),
  paused: z.boolean(),
  watch: RoutineWatch.nullable(),
  quietHours: QuietHours.nullable(),
  /** A check-in: the bot sees recent activity and says something only if it is worth saying. */
  checkIn: z.boolean(),
  /** When the watched page was last checked (whether or not it changed). */
  checkedAt: z.int().nullable(),
  threadId: ThreadId,
  /** Epoch ms of the next run; null while paused. */
  nextAt: z.int().nullable(),
  lastRunAt: z.int().nullable(),
  /** When this becomes true (the bot judges each run), the routine stops. */
  stopWhen: z.string().nullable(),
  /** Why the routine paused itself (finished, or failed too often); null when the user paused it. */
  pausedReason: z.string().nullable(),
  missed: MissedRunPolicy,
  onLimit: LimitPolicy,
  /** The newest runs first. */
  runs: z.array(RoutineRun),
})

export type Routine = z.infer<typeof Routine>

/** Create a routine (no `id`) or change one. */
export const SaveRoutineInput = z.object({
  id: z.int().optional(),
  name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(8000),
  schedule: RoutineSchedule,
  timezone: z.string().min(1).max(64),
  /** null or absent: run every time. */
  watch: RoutineWatch.nullable().optional(),
  quietHours: QuietHours.nullable().optional(),
  checkIn: z.boolean().optional(),
  stopWhen: z.string().trim().max(500).nullable().optional(),
  /** Absent: skip missed runs. */
  missed: MissedRunPolicy.optional(),
  /** Absent: wait for the reset. */
  onLimit: LimitPolicy.optional(),
})

export type SaveRoutineInput = z.infer<typeof SaveRoutineInput>

export const RoutineIdInput = z.object({ id: z.int() })

export type RoutineIdInput = z.infer<typeof RoutineIdInput>

export const SetRoutinePausedInput = z.object({ id: z.int(), paused: z.boolean() })

export type SetRoutinePausedInput = z.infer<typeof SetRoutinePausedInput>
