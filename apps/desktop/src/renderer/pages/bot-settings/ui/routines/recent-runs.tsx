import type { RoutineRun } from "@vex/core/routines/schema"

import { StatusDot, type StatusTone } from "@/shared/ui/status-chip"

import { fullTime, timeAgo } from "../../model/moments"

/** How one run outcome shows: its words and dot tone. */
interface RunLook {
  label: string
  tone: StatusTone
}

const OUTCOME = {
  messaged: { label: "Messaged you", tone: "success" },
  quiet: { label: "Nothing to report", tone: "neutral" },
  failed: { label: "Couldn't finish", tone: "failure" },
  skipped: { label: "Skipped", tone: "warning" },
  unchanged: { label: "Watch unchanged", tone: "neutral" },
  baseline: { label: "Watch baseline saved", tone: "neutral" },
  blocked: { label: "Action blocked by rules", tone: "warning" },
  watch_failed: { label: "Watch check failed", tone: "failure" },
} satisfies Record<RoutineRun["outcome"], RunLook>

/** The last run's outcome, and the recent runs on demand. Times are relative; hover for the moment. */
export function RecentRuns({ runs }: { runs: RoutineRun[] }) {
  const [last] = runs

  if (!last) return null

  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex w-fit cursor-pointer items-center gap-2 rounded-xs outline-none select-none hover:text-foreground focus-visible:focus-ring">
        <StatusDot tone={OUTCOME[last.outcome].tone} />
        <span>
          Last run: {OUTCOME[last.outcome].label},{" "}
          <time dateTime={new Date(last.at).toISOString()} title={fullTime(last.at)}>
            {timeAgo(last.at)}
          </time>
        </span>
      </summary>
      <ul className="mt-2 grid gap-1 pl-4">
        {runs.map((run) => (
          <li key={run.at} className="flex items-center gap-2">
            <StatusDot tone={OUTCOME[run.outcome].tone} />
            <span>
              <time dateTime={new Date(run.at).toISOString()} title={fullTime(run.at)}>
                {timeAgo(run.at)}
              </time>{" "}
              · {OUTCOME[run.outcome].label}
              {run.note ? ` · ${run.note}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}
