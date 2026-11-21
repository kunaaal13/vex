// A time of day in the reader's clock. Schedules and quiet hours store "HH:MM"; every place that
// shows one formats it here with the locale's own hour cycle, so a screen never reads
// "Weekdays at 18:00" beside "Next: 6:00 PM".

import { describeSchedule } from "@vex/core/routines/schedule"
import type { RoutineSchedule } from "@vex/core/routines/schema"

/** The locale's own clock (12- or 24-hour), for a time of day with no date. */
const CLOCK = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
})

/** "18:30" in the reader's clock ("6:30 PM" or "18:30"). */
export function clockTime(time: string): string {
  const [hour = 0, minute = 0] = time.split(":").map(Number)

  return CLOCK.format(Date.UTC(2000, 0, 1, hour, minute))
}

/** A schedule in words, its time of day in the reader's clock ("Weekdays at 8:30 AM"). */
export function scheduleText(schedule: RoutineSchedule): string {
  if ("time" in schedule) return describeSchedule({ ...schedule, time: clockTime(schedule.time) })

  return describeSchedule(schedule)
}
