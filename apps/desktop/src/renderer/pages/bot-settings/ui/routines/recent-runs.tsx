import type { RoutineRun } from "@vex/core/routines/schema"
import { cn } from "cn"

import { ChevronRight } from "@/shared/ui/icons"

/** How one run outcome shows: its words and dot colour. */
interface RunLook {
  label: string
  dot: string
}

const OUTCOME = {
  messaged: { label: "Messaged you", dot: "bg-muted-foreground" },
  quiet: { label: "Nothing to report", dot: "bg-muted-foreground" },
  failed: { label: "Couldn't finish", dot: "bg-muted-foreground" },
  skipped: { label: "Skipped", dot: "bg-muted-foreground" },
  unchanged: { label: "Watch unchanged", dot: "bg-muted-foreground" },
  baseline: { label: "Watch baseline saved", dot: "bg-muted-foreground" },
  blocked: { label: "Action blocked by rules", dot: "bg-muted-foreground" },
  watch_failed: { label: "Watch check failed", dot: "bg-muted-foreground" },
} satisfies Record<RoutineRun["outcome"], RunLook>

/** The last run's outcome, and the recent runs on demand. */
export function RecentRuns({ runs }: { runs: RoutineRun[] }) {
  const [last] = runs

  if (!last) return null

  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex cursor-pointer items-start gap-2 rounded-sm text-start leading-relaxed hover:text-foreground focus-visible:focus-ring">
        <ChevronRight
          className="mt-0.5 size-3.5 shrink-0 group-open:rotate-90"
          aria-hidden="true"
        />
        <span
          className={cn("mt-1.5 size-2 shrink-0 rounded-full", OUTCOME[last.outcome].dot)}
          aria-hidden="true"
        />
        Last run: {OUTCOME[last.outcome].label}, {new Date(last.at).toLocaleString()}
      </summary>
      <ul className="mt-2 grid gap-2 ps-4">
        {runs.map((run) => (
          <li key={run.at} className="flex flex-wrap items-start gap-2 leading-relaxed">
            <span
              className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", OUTCOME[run.outcome].dot)}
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
