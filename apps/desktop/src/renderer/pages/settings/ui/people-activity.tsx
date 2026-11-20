import { useQuery } from "@tanstack/react-query"
import { errorMessage } from "@vex/core/shared/errors"
import type { Person } from "@vex/core/usage/schema"
import { useMemo } from "react"

import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { SettingsCard, SettingsEmptyState, SettingsSection } from "@/shared/ui/settings-panel"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

import {
  activityTotals,
  axisTop,
  type ChartDay,
  chartDays,
  type ReportDay,
} from "../lib/activity-chart"

/** The window the chart shows, in days. */
const WINDOW_DAYS = 14
/** How many of the most active people the chart names under it. */
const TOP_PEOPLE = 5

const whole = new Intl.NumberFormat("en")
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
const dayLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" })

/** "Nov 18" for a `YYYY-MM-DD` UTC day. */
const formatDay = (day: string) => dayLabel.format(new Date(`${day}T00:00:00Z`))

const turnsLabel = (turns: number) => `${whole.format(turns)} ${turns === 1 ? "turn" : "turns"}`

/** A column's hover target: the whole height of the plot, not just the bar, and not a tab stop. */
const COLUMN = <div className="group flex h-full min-w-0 flex-1 items-end justify-center" />

/** One day's column: the whole height is the hover target, the bar grows from the baseline. */
function DayColumn({ day, top }: { day: ChartDay; top: number }) {
  const height = (day.turns / top) * 100
  const bar = useMemo(() => ({ height: `${height}%` }), [height])

  return (
    <Tooltip>
      <TooltipTrigger delay={0} render={COLUMN}>
        {day.turns > 0 ? (
          <div
            className="w-full max-w-6 rounded-t-[4px] bg-foreground/60 transition-colors group-hover:bg-foreground motion-reduce:transition-none"
            style={bar}
          />
        ) : null}
      </TooltipTrigger>
      <TooltipContent>
        <span className="font-medium">{formatDay(day.day)}</span>
        <span className="text-muted-foreground">
          {" "}
          · {turnsLabel(day.turns)} · {compact.format(day.tokens)} tokens
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

/** Turns per UTC day as columns over one baseline, with the axis top and the first and last day. */
function ActivityColumns({ days }: { days: ChartDay[] }) {
  const top = axisTop(Math.max(0, ...days.map((day) => day.turns)))

  return (
    <div aria-hidden="true">
      <div className="flex gap-2">
        <div className="relative h-32 flex-1 border-b border-border">
          <div className="absolute inset-x-0 top-0 border-t border-border/60" />
          <div className="relative flex h-full items-end gap-0.5">
            {days.map((day) => (
              <DayColumn key={day.day} day={day} top={top} />
            ))}
          </div>
        </div>
        <div className="flex h-32 flex-col justify-between text-2xs text-muted-foreground tabular-nums">
          <span className="-mt-1.5">{whole.format(top)}</span>
          <span className="-mb-1.5">0</span>
        </div>
      </div>
      <div className="mt-1.5 flex justify-between pr-8 text-2xs text-muted-foreground">
        <span>{days[0] ? formatDay(days[0].day) : null}</span>
        <span>{days.at(-1) ? "Today" : null}</span>
      </div>
    </div>
  )
}

/** The chart's table view, for screen readers: one row per day. */
function ActivityTable({ days }: { days: ChartDay[] }) {
  return (
    <table className="sr-only">
      <caption>Turns and tokens per day, in UTC</caption>
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col">Turns</th>
          <th scope="col">Tokens</th>
        </tr>
      </thead>
      <tbody>
        {days.map((day) => (
          <tr key={day.day}>
            <th scope="row">{formatDay(day.day)}</th>
            <td>{day.turns}</td>
            <td>{day.tokens}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** What the activity report endpoint answers, as far as the chart reads it. */
export interface ActivityReportData {
  configured: boolean
  available: boolean
  reason: string | null
  since: number
  until: number
  days: ReportDay[]
  people: { userId: string; turns: number }[]
}

/**
 * The report once it has answered: how to turn the ledger on, a read failure with a retry, or the
 * chart with its totals and the most active people. `names` maps account IDs to display names.
 */
export function ActivityReport({
  data,
  names,
  onRetry,
}: {
  data: ActivityReportData
  names: ReadonlyMap<string, string>
  onRetry: () => void
}) {
  if (!data.configured) {
    return (
      <SettingsEmptyState>
        Activity history is off on this Vex. To chart turns across everyone, set
        ANALYTICS_DATABASE_URL on the API Worker; monthly usage below still counts every turn.
      </SettingsEmptyState>
    )
  }

  if (!data.available) {
    return (
      <SettingsEmptyState>
        <p role="alert">Activity history could not be read. Try again in a minute.</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </SettingsEmptyState>
    )
  }

  const days = chartDays(data)
  const totals = activityTotals(days)
  const busiest = data.people.slice(0, TOP_PEOPLE)

  return (
    <div className="grid gap-4 p-4">
      <p className="text-sm">
        <span className="font-medium tabular-nums">{turnsLabel(totals.turns)}</span>
        <span className="text-muted-foreground"> · {compact.format(totals.tokens)} tokens</span>
      </p>
      {totals.turns === 0 ? (
        <p className="text-xs text-muted-foreground">
          No turns recorded in this window. The ledger counts turns from when it was turned on.
        </p>
      ) : null}
      <ActivityColumns days={days} />
      <ActivityTable days={days} />
      {busiest.length > 0 ? (
        <ul className="grid gap-1 text-xs" aria-label="Most active people">
          {busiest.map((person) => (
            <li key={person.userId} className="flex justify-between gap-3">
              <span className="truncate">{names.get(person.userId) ?? "Former member"}</span>
              <span className="text-muted-foreground tabular-nums">{turnsLabel(person.turns)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {data.reason ? <p className="text-xs text-muted-foreground">{data.reason}</p> : null}
    </div>
  )
}

/**
 * The last two weeks of turns across everyone on this Vex, from the instance's turn ledger. The
 * ledger is optional, so an instance without one says how to turn it on instead of drawing zeros.
 */
export function PeopleActivity({ userId, people }: { userId: string; people: Person[] | null }) {
  const report = useQuery(hubQueries.instanceActivity(userId, WINDOW_DAYS))

  const names = new Map(people?.map((person) => [person.id, person.name || person.email]))
  const retry = () => void report.refetch()

  return (
    <SettingsSection
      title="Activity"
      description={`Turns across everyone in the last ${WINDOW_DAYS} days, by UTC day.`}
    >
      <SettingsCard>
        {report.isPending ? (
          <Delayed>
            <p className="p-4 text-md text-muted-foreground">Loading…</p>
          </Delayed>
        ) : null}
        {report.error ? (
          <SettingsEmptyState>
            <p role="alert">{errorMessage(report.error, "Could not load activity.")}</p>
            <Button size="sm" variant="outline" onClick={retry}>
              Try again
            </Button>
          </SettingsEmptyState>
        ) : null}
        {report.data ? <ActivityReport data={report.data} names={names} onRetry={retry} /> : null}
      </SettingsCard>
    </SettingsSection>
  )
}
