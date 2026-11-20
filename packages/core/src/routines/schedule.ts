import type { QuietHours, RoutineSchedule } from "@vex/core/routines/schema"

import { type Cron, cronDayMatches, cronError, parseCron } from "./cron"

/**
 * Routine timing, pure: the next run after a moment, read in the routine's timezone (DST
 * included, via `Intl`). No clock reads; callers pass `after`.
 */

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

interface ZonedDate {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: number
}

/** The calendar date and time `ms` shows on a clock in `timezone`. */
function zoned(ms: number, timezone: string): ZonedDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
  }).formatToParts(ms)

  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? ""

  return {
    year: Number(part("year")),
    month: Number(part("month")),
    day: Number(part("day")),
    hour: Number(part("hour")),
    minute: Number(part("minute")),
    weekday: WEEKDAYS.findIndex((day) => day === part("weekday")),
  }
}

/** How far `timezone` is ahead of UTC at `ms`, in ms. */
function offsetAt(ms: number, timezone: string): number {
  const local = zoned(ms, timezone)

  return (
    Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) -
    Math.floor(ms / 60_000) * 60_000
  )
}

/** In an overlap use the first occurrence. In a gap use the first valid minute after it. */
function fromZoned(date: Omit<ZonedDate, "weekday">, timezone: string): number {
  const target = Date.UTC(date.year, date.month - 1, date.day, date.hour, date.minute)
  const beforeOffset = offsetAt(target - DAY_MS, timezone)
  const afterOffset = offsetAt(target + DAY_MS, timezone)

  if (beforeOffset === afterOffset) return target - beforeOffset

  let first = target - Math.max(beforeOffset, afterOffset)
  let last = target - Math.min(beforeOffset, afterOffset)
  const firstOffset = offsetAt(first, timezone)

  if (first + firstOffset === target) return first

  if (last + offsetAt(last, timezone) === target) return last

  // A skipped interval maps to one instant so consecutive cron minutes stay in order.
  while (last - first > 60_000) {
    const middle = Math.floor((first + last) / 120_000) * 60_000

    if (offsetAt(middle, timezone) === firstOffset) first = middle
    else last = middle
  }

  return last
}

/**
 * Every instant `timezone`'s clock shows `date`, in order: both in a fall-back overlap, otherwise
 * the one `fromZoned` picks (the first valid minute after a spring-forward gap).
 */
function instantsAt(date: Omit<ZonedDate, "weekday">, timezone: string): number[] {
  const target = Date.UTC(date.year, date.month - 1, date.day, date.hour, date.minute)
  const offsets = new Set([
    offsetAt(target - DAY_MS, timezone),
    offsetAt(target + DAY_MS, timezone),
  ])

  const exact = [...offsets].flatMap((offset) => {
    const at = target - offset

    return at + offsetAt(at, timezone) === target ? [at] : []
  })

  return exact.length > 0 ? exact.toSorted((a, b) => a - b) : [fromZoned(date, timezone)]
}

/** Whether `timezone` is one `Intl` knows. */
export function isTimezone(timezone: string): boolean {
  try {
    const format = new Intl.DateTimeFormat("en-US", { timeZone: timezone })

    return format.resolvedOptions().timeZone !== ""
  } catch {
    return false
  }
}

/** Days in a month (1–12) of a year. */
function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** The first monthly run after `after`: this month's day if still ahead, else next month's. */
function nextMonthly(
  schedule: { day: number; time: string },
  timezone: string,
  after: number,
): number {
  const [hour = 0, minute = 0] = schedule.time.split(":").map(Number)
  const now = zoned(after, timezone)

  for (let step = 0; step <= 1; step++) {
    const month = ((now.month - 1 + step) % 12) + 1
    const year = now.year + Math.floor((now.month - 1 + step) / 12)
    const day = Math.min(schedule.day, daysIn(year, month))
    const at = fromZoned({ year, month, day, hour, minute }, timezone)

    if (at > after) return at
  }

  throw new Error("No monthly run found")
}

/**
 * The first cron run after `after`, on `timezone`'s clock: walks calendar days (four years covers
 * a 29 February) and tries each matching day's times in order. Null when no day ever matches.
 */
function nextCron(cron: Cron, timezone: string, after: number): number | null {
  const start = zoned(after, timezone)

  for (let offset = 0; offset <= 4 * 366; offset++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + offset))
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth() + 1
    const day = date.getUTCDate()

    if (!cronDayMatches(cron, year, month, day)) continue

    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        const at = fromZoned({ year, month, day, hour, minute }, timezone)

        if (at > after) return at
      }
    }
  }

  return null
}

/** The one run of a `once` schedule, on `timezone`'s clock. */
export function onceAt(schedule: { date: string; time: string }, timezone: string): number {
  const [year = 0, month = 1, day = 1] = schedule.date.split("-").map(Number)
  const [hour = 0, minute = 0] = schedule.time.split(":").map(Number)

  return fromZoned({ year, month, day, hour, minute }, timezone)
}

/**
 * The first run strictly after `after` (epoch ms), or null when there is none (a `once` passed, a
 * cron date that never comes). Throws on a cron expression `cronError` rejects.
 */
export function nextRunAt(
  schedule: RoutineSchedule,
  timezone: string,
  after: number,
): number | null {
  if (schedule.kind === "every") return after + schedule.hours * HOUR_MS

  if (schedule.kind === "minutes") return after + schedule.minutes * 60_000

  if (schedule.kind === "monthly") return nextMonthly(schedule, timezone, after)

  if (schedule.kind === "cron") return nextCron(parseCron(schedule.expression), timezone, after)

  if (schedule.kind === "once") {
    const at = onceAt(schedule, timezone)

    return at > after ? at : null
  }

  const [hour = 0, minute = 0] = schedule.time.split(":").map(Number)
  const start = zoned(after, timezone)

  // Walk forward day by day (eight covers any weekly gap) until a matching day's time is ahead.
  for (let offset = 0; offset <= 8; offset++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + offset))
    const day = {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      weekday: date.getUTCDay(),
    }

    const fits =
      schedule.kind === "daily" ||
      (schedule.kind === "weekdays" && day.weekday >= 1 && day.weekday <= 5) ||
      (schedule.kind === "weekly" && day.weekday === schedule.day)

    const at = fromZoned({ year: day.year, month: day.month, day: day.day, hour, minute }, timezone)

    if (fits && at > after) return at
  }

  throw new Error("No run found in the next eight days")
}

/** 1st, 2nd, 3rd, 4th … 21st, 31st. */
function ordinal(day: number): string {
  const teen = day % 100 >= 11 && day % 100 <= 13
  const suffix = teen ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th")

  return `${day}${suffix}`
}

/** "Every day at 09:00", "Weekdays at 18:30", "Mondays at 08:00", "Every 4 hours". */
export function describeSchedule(schedule: RoutineSchedule): string {
  switch (schedule.kind) {
    case "daily": {
      return `Every day at ${schedule.time}`
    }

    case "weekdays": {
      return `Weekdays at ${schedule.time}`
    }

    case "weekly": {
      return `${DAY_NAMES[schedule.day]}s at ${schedule.time}`
    }

    case "every": {
      return schedule.hours === 1 ? "Every hour" : `Every ${schedule.hours} hours`
    }

    case "monthly": {
      return `Monthly on the ${ordinal(schedule.day)} at ${schedule.time}`
    }

    case "once": {
      return `Once, on ${schedule.date} at ${schedule.time}`
    }

    case "cron": {
      return `Custom schedule (${schedule.expression})`
    }
  }

  return `Every ${schedule.minutes} minutes`
}

const minutesOf = (time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number)

  return hour * 60 + minute
}

/** Whether `at` falls inside quiet hours on `timezone`'s clock (a window may cross midnight). */
export function isQuiet(at: number, quiet: QuietHours, timezone: string): boolean {
  const local = zoned(at, timezone)
  const now = local.hour * 60 + local.minute
  const start = minutesOf(quiet.start)
  const end = minutesOf(quiet.end)

  return start <= end ? now >= start && now < end : now >= start || now < end
}

/**
 * `at`, or when quiet hours end if `at` falls inside them: the first moment after `at` the clock
 * shows the end time. Unlike a daily run, a repeated hour's second pass counts, so a fall back
 * never defers work a day.
 */
export function afterQuiet(at: number, quiet: QuietHours | null, timezone: string): number {
  if (!quiet || !isQuiet(at, quiet, timezone)) return at

  const [hour = 0, minute = 0] = quiet.end.split(":").map(Number)
  const start = zoned(at, timezone)

  // The end is at most a day away on the clock; a third day covers a DST shift.
  for (let offset = 0; offset <= 2; offset++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + offset))
    const day = {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    }
    const end = instantsAt({ ...day, hour, minute }, timezone).find((instant) => instant > at)

    if (end !== undefined) return end
  }

  return at
}

/** Why a schedule cannot run (a cron expression it cannot read), or null when it can. */
export function scheduleError(schedule: RoutineSchedule): string | null {
  return schedule.kind === "cron" ? cronError(schedule.expression) : null
}

/** The next three scheduled runs, using the same timezone and quiet-hour rules as execution. */
export function upcomingRuns(
  schedule: RoutineSchedule,
  quiet: QuietHours | null,
  timezone: string,
  after: number,
  nextAt: number | null = null,
): number[] {
  // A draft still being typed (a half-written cron) previews nothing instead of throwing.
  if (!isTimezone(timezone) || scheduleError(schedule)) return []

  const runs: number[] = []
  let cursor = after

  for (let index = 0; index < 3; index++) {
    const next =
      index === 0 && nextAt !== null && nextAt > after
        ? nextAt
        : nextRunOutsideQuiet(schedule, quiet, timezone, cursor)

    if (next === null) break

    cursor = next
    runs.push(cursor)
  }

  return runs
}

/** The next run after `after`, moved past quiet hours; null when there is none. */
export function nextRunOutsideQuiet(
  schedule: RoutineSchedule,
  quiet: QuietHours | null,
  timezone: string,
  after: number,
): number | null {
  const next = nextRunAt(schedule, timezone, after)

  return next === null ? null : afterQuiet(next, quiet, timezone)
}
