import { upcomingRuns } from "@vex/core/routines/schedule"
import type { QuietHours, RoutineSchedule } from "@vex/core/routines/schema"

import { useNow } from "@/shared/hooks/use-now"

/** Shows the next three runs in the viewer's timezone before they enable or save a schedule. */
export function RoutinePreview({
  schedule,
  quietHours,
  timezone,
  nextAt = null,
}: {
  schedule: RoutineSchedule
  quietHours: QuietHours | null
  timezone: string
  nextAt?: number | null
}) {
  const now = useNow(60_000)

  const runs = upcomingRuns(schedule, quietHours, timezone, now, nextAt)

  return (
    <div className="grid gap-1 text-xs leading-relaxed text-muted-foreground">
      <p className="font-medium text-foreground">Next scheduled runs · your local time</p>
      {runs.length === 0 ? <p>Choose a valid timezone to preview runs.</p> : null}
      <ul className="grid gap-1 tabular-nums">
        {runs.map((at) => (
          <li key={at}>
            <time dateTime={new Date(at).toISOString()}>
              {new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            </time>
          </li>
        ))}
      </ul>
      <p>Quiet hours included. Busy chats and unchanged watches may skip a run.</p>
    </div>
  )
}
