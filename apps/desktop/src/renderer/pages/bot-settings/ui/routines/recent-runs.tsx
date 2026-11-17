import type { RoutineRun } from "@vex/core/protocol/routines"
import { cn } from "cn"

/** How one run outcome shows: its words and dot colour. */
interface RunLook {
  label: string
  dot: string
}

const OUTCOME = {
  messaged: { label: "Messaged you", dot: "bg-success" },
  quiet: { label: "Nothing to report", dot: "bg-muted-foreground/50" },
  failed: { label: "Couldn't finish", dot: "bg-destructive" },
  skipped: { label: "Skipped", dot: "bg-warning" },
  unchanged: { label: "Watch unchanged", dot: "bg-muted-foreground" },
  baseline: { label: "Watch baseline saved", dot: "bg-muted-foreground" },
  blocked: { label: "Action blocked by rules", dot: "bg-warning" },
  watch_failed: { label: "Watch check failed", dot: "bg-destructive" },
} satisfies Record<RoutineRun["outcome"], RunLook>

/** The last run's outcome, and the recent runs on demand. */
export function RecentRuns({ runs }: { runs: RoutineRun[] }) {
  const [last] = runs

  if (!last) return null

  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex cursor-pointer items-center gap-2 select-none hover:text-foreground">
        <span className={cn("size-2 rounded-full", OUTCOME[last.outcome].dot)} aria-hidden="true" />
        Last run: {OUTCOME[last.outcome].label}, {new Date(last.at).toLocaleString()}
      </summary>
      <ul className="mt-2 grid gap-1 pl-4">
        {runs.map((run) => (
          <li key={run.at} className="flex items-center gap-2">
            <span
              className={cn("size-1.5 rounded-full", OUTCOME[run.outcome].dot)}
              aria-hidden="true"
            />
            {new Date(run.at).toLocaleString()} · {OUTCOME[run.outcome].label}
            {run.note ? ` · ${run.note}` : ""}
          </li>
        ))}
      </ul>
    </details>
  )
}
