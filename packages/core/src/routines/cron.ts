/**
 * Custom routine schedules as standard five-field cron (`minute hour day-of-month month
 * day-of-week`), read on the routine's timezone clock. Pure: no clock reads.
 *
 * Each field takes `*`, a number, a range `a-b`, a step `*\/n` or `a-b/n`, and comma lists of
 * those; months and weekdays also take three-letter names (`JAN`, `MON`). Weekday 7 is Sunday,
 * like 0. As in Vixie cron, a day field starting with `*` (`*`, `*\/2`) is unrestricted: when
 * both day fields are restricted a day matching either runs, otherwise a day must match both.
 */

import { errorMessage } from "@vex/core/utils/errors"

/** The values each field allows, in the order they appear. */
const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
] as const

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]

/** Routines never run more often than this, like the `minutes` schedule. */
export const CRON_MIN_GAP_MINUTES = 5

/** A parsed expression: the allowed values per field, and which day fields start with `*`. */
export interface Cron {
  minutes: number[]
  hours: number[]
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  anyDay: boolean
  anyWeekday: boolean
}

/** A field's number, or a month or weekday name in its place. */
function valueOf(text: string, field: number): number {
  const upper = text.toUpperCase()
  const names = field === 3 ? MONTHS : field === 4 ? WEEKDAYS : []
  const named = names.indexOf(upper)

  if (named >= 0) return field === 3 ? named + 1 : named

  if (!/^\d+$/.test(text)) throw new Error(`"${text}" is not a number`)

  return Number(text)
}

/** Every value one field allows. */
function parseField(text: string, field: number): number[] {
  const { name, min, max } = FIELDS[field] ?? FIELDS[0]
  const values = new Set<number>()

  for (const part of text.split(",")) {
    const [range = "", stepText] = part.split("/")
    const step = stepText === undefined ? 1 : valueOf(stepText, -1)

    if (step < 1) throw new Error(`The ${name} step must be 1 or more`)

    const [low, high] =
      range === "*"
        ? [min, max]
        : range.includes("-")
          ? range.split("-").map((bound) => valueOf(bound, field))
          : [valueOf(range, field), stepText === undefined ? valueOf(range, field) : max]

    if (low === undefined || high === undefined || low < min || high > max || low > high) {
      throw new Error(`The ${name} must be between ${min} and ${max}`)
    }

    for (let value = low; value <= high; value += step) values.add(value)
  }

  return [...values].toSorted((a, b) => a - b)
}

/** Parses a cron expression; throws with a reason the user can act on. */
export function parseCron(expression: string): Cron {
  const parts = expression.trim().split(/\s+/)

  if (parts.length !== 5) {
    throw new Error("Use five fields: minute hour day-of-month month day-of-week")
  }

  const [minute = "", hour = "", day = "", month = "", weekday = ""] = parts
  const minutes = parseField(minute, 0)

  // The tightest gap between two runs in the same or the next hour.
  const gaps = minutes.map((value, index) => (minutes[index + 1] ?? (minutes[0] ?? 0) + 60) - value)

  if (minutes.length > 1 && Math.min(...gaps) < CRON_MIN_GAP_MINUTES) {
    throw new Error(`Runs must be at least ${CRON_MIN_GAP_MINUTES} minutes apart`)
  }

  return {
    minutes,
    hours: parseField(hour, 1),
    days: new Set(parseField(day, 2)),
    months: new Set(parseField(month, 3)),
    // Weekday 7 is another name for Sunday.
    weekdays: new Set(parseField(weekday, 4).map((value) => value % 7)),
    anyDay: day.startsWith("*"),
    anyWeekday: weekday.startsWith("*"),
  }
}

/** Why an expression cannot be a schedule, or null when it can. */
export function cronError(expression: string): string | null {
  try {
    parseCron(expression)

    return null
  } catch (cause) {
    return errorMessage(cause, "Not a cron expression")
  }
}

/** Whether a calendar date (month 1–12) is one of the expression's days. */
export function cronDayMatches(cron: Cron, year: number, month: number, day: number): boolean {
  if (!cron.months.has(month)) return false

  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  const byDay = cron.days.has(day)
  const byWeekday = cron.weekdays.has(weekday)

  // A star field keeps its own values (`*/2` is odd days), so both must match.
  if (cron.anyDay || cron.anyWeekday) return byDay && byWeekday

  return byDay || byWeekday
}
