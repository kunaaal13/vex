import { z } from "zod"

import { BotId } from "./hub-socket"
import { ThreadId } from "./ids"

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
])

export type RoutineSchedule = z.infer<typeof RoutineSchedule>

/** A page a routine watches: its run is skipped unless the page's text changed since last check. */
export const RoutineWatch = z.object({ url: z.url().startsWith("http") })

export type RoutineWatch = z.infer<typeof RoutineWatch>

/** A routine as the browser sees it. Its runs land in its own chat (`threadId`). */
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
  /** When the watched page was last checked (whether or not it changed). */
  checkedAt: z.int().nullable(),
  threadId: ThreadId,
  /** Epoch ms of the next run; null while paused. */
  nextAt: z.int().nullable(),
  lastRunAt: z.int().nullable(),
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
})

export type SaveRoutineInput = z.infer<typeof SaveRoutineInput>

export const RoutineIdInput = z.object({ id: z.int() })

export type RoutineIdInput = z.infer<typeof RoutineIdInput>

export const SetRoutinePausedInput = z.object({ id: z.int(), paused: z.boolean() })

export type SetRoutinePausedInput = z.infer<typeof SetRoutinePausedInput>
