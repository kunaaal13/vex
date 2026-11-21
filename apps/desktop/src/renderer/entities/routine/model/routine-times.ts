// Routine run moments in one clock: the next and last run format through Intl with the reader's
// locale (and its hour cycle), matching the schedule text from shared/lib/clock-time. Every page
// that shows a routine's time spends these.

/** A next run within the week: weekday and time. */
const WEEKDAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
})

/** A moment this year: day and time, no year. */
const THIS_YEAR = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

/** A moment in another year, which needs the year to be read right. */
const OTHER_YEAR = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

/** The reader's timezone, so a routine on the same clock need not repeat it. */
const LOCAL_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone

/** A run moment in the reader's clock; the year only when it is not this year. */
export function runTime(at: number, now = Date.now()): string {
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear()

  return sameYear ? THIS_YEAR.format(at) : OTHER_YEAR.format(at)
}

/** The full moment for a tooltip, in the reader's clock. */
export function fullTime(at: number): string {
  return OTHER_YEAR.format(at)
}

/** "Mon 8:00 AM": when the next run is, in the reader's clock; "Paused" when none is due. */
export function whenNext(at: number | null): string {
  if (at === null) return "Paused"

  return WEEKDAY.format(at)
}

/** The routine's timezone, or null when it is the reader's own and needs no mention. */
export function foreignZone(timezone: string): string | null {
  return timezone === LOCAL_ZONE ? null : timezone
}
