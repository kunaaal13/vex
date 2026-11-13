import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { TriangleAlert } from "lucide-react"

import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { desktopBridge } from "@/shared/lib/desktop"
import {
  mergePlanReadings,
  type PlanEngine,
  type PlanReading,
  resetsIn,
  type UsageTone,
  usageTone,
} from "@/shared/lib/plan-usage"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/shared/ui/hover-card"

const ENGINE_LABEL: Record<PlanEngine, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
}

/** How to sign in, per engine, for a ring with no login anywhere. */
const SIGN_IN_HINT: Record<PlanEngine, string> = {
  "claude-code": "Not signed in. Run claude in Terminal, or sign in under Settings → Engines.",
  codex: "Not signed in. Run codex login in Terminal, or sign in under Settings → Engines.",
}

/** What a reading without numbers means. */
const STATUS_NOTICE: Partial<Record<PlanReading["status"], string>> = {
  stale: "The sign-in has expired. It renews the next time the CLI runs.",
  error: "Could not read usage just now. It tries again in a few minutes.",
}

const TONE_STROKE: Record<UsageTone, string> = {
  healthy: "stroke-emerald-500",
  fair: "stroke-yellow-500",
  low: "stroke-orange-500",
  critical: "stroke-red-500",
}

const TONE_FILL: Record<UsageTone, string> = {
  healthy: "bg-emerald-500",
  fair: "bg-yellow-500",
  low: "bg-orange-500",
  critical: "bg-red-500",
}

/** Ring geometry: one window in a 28px box, two (5-hour outside, week inside) in 34px. */
const SINGLE = { size: 28, stroke: 2.5, box: "size-7", icon: "size-3.5" }
const DOUBLE = { size: 34, stroke: 2.25, box: "size-8.5", icon: "size-3" }
const RING_SPACING = 4.5

type Window = PlanReading["windows"][number]

const remainingOf = (window: Window) => Math.round(100 - window.usedPercent)

/** The windows the rings draw: the 5-hour session, then the week. */
function ringWindows(reading: PlanReading): Window[] {
  return ["5h", "Weekly"].flatMap((label) => reading.windows.filter((w) => w.label === label))
}

/** The engine's mark inside rings of what is left. */
function Rings({ reading }: { reading: PlanReading }) {
  const windows = ringWindows(reading)
  const ring = windows.length > 1 ? DOUBLE : SINGLE
  const outer = (ring.size - ring.stroke) / 2
  const tracks = windows.length > 0 ? windows : [null]

  return (
    <>
      <svg
        viewBox={`0 0 ${ring.size} ${ring.size}`}
        className={cn("-rotate-90", ring.box)}
        fill="none"
        aria-hidden="true"
      >
        {tracks.map((window, index) => {
          const radius = outer - index * RING_SPACING
          const remaining = window ? remainingOf(window) : 0

          return (
            <g key={window?.label ?? "empty"}>
              <circle
                cx={ring.size / 2}
                cy={ring.size / 2}
                r={radius}
                strokeWidth={ring.stroke}
                className="stroke-current opacity-15"
              />
              {remaining > 0 ? (
                <circle
                  cx={ring.size / 2}
                  cy={ring.size / 2}
                  r={radius}
                  strokeWidth={ring.stroke}
                  strokeLinecap="round"
                  pathLength={100}
                  strokeDasharray={`${remaining} 100`}
                  className={cn(
                    "transition-[stroke-dasharray] duration-500 motion-reduce:transition-none",
                    TONE_STROKE[usageTone(remaining)],
                  )}
                />
              ) : null}
            </g>
          )
        })}
      </svg>
      <EngineLogo
        engine={reading.engineId}
        className={cn("absolute", ring.icon, reading.status !== "ok" && "opacity-50")}
      />
    </>
  )
}

/** One limit in the card: its name and what is left, the reset on the right, a bar below. */
function LimitRow({ window, now }: { window: Window; now: number }) {
  const remaining = remainingOf(window)
  const reset = resetsIn(window.resetsAt, now)

  return (
    <div className="grid gap-1 leading-tight">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 font-medium text-foreground">{window.label}</span>
          <span className="truncate text-foreground tabular-nums">{remaining}% left</span>
        </div>
        {reset ? (
          <span className="text-right text-muted-foreground tabular-nums">Resets {reset}</span>
        ) : null}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted/80">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none",
            TONE_FILL[usageTone(remaining)],
          )}
          style={{ width: `${remaining}%` }}
        />
      </div>
    </div>
  )
}

/** One engine's ring, with a hover card of every limit. Click opens Settings → Engines. */
function UsageRing({ reading, now }: { reading: PlanReading; now: number }) {
  const label = ENGINE_LABEL[reading.engineId]
  const windows = ringWindows(reading)
  const summary = windows.map((w) => `${w.label} ${remainingOf(w)}% left`).join(", ")

  const notice =
    reading.status === "signed-out" ? SIGN_IN_HINT[reading.engineId] : STATUS_NOTICE[reading.status]

  return (
    <HoverCard>
      <HoverCardTrigger
        render={
          <Link
            to="/settings/engines"
            aria-label={`${label} usage: ${summary || "not available"}`}
            className="relative grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
          />
        }
      >
        <Rings reading={reading} />
      </HoverCardTrigger>
      <HoverCardContent>
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-foreground">{label} usage</span>
            {reading.plan ? (
              <span className="shrink-0 text-muted-foreground capitalize">{reading.plan}</span>
            ) : null}
          </div>
          {windows.length > 1 ? (
            <div className="flex items-center gap-3 text-muted-foreground">
              {windows.map((window, index) => (
                <span key={window.label} className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      TONE_FILL[usageTone(remainingOf(window))],
                    )}
                    aria-hidden="true"
                  />
                  {window.label} · {index === 0 ? "outer" : "inner"}
                </span>
              ))}
            </div>
          ) : null}
          {notice ? (
            <p className="flex items-start gap-1.5 leading-relaxed text-amber-600 dark:text-amber-300/90">
              <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </p>
          ) : null}
          {reading.windows.map((window) => (
            <LimitRow key={window.label} window={window} now={now} />
          ))}
          {reading.lines.map((line) => (
            <div key={line.label} className="flex items-baseline justify-between gap-3">
              <span className="font-medium text-foreground">{line.label}</span>
              <span className="text-right text-muted-foreground tabular-nums">{line.value}</span>
            </div>
          ))}
          {reading.source ? (
            <p className="text-muted-foreground">
              {reading.source === "computer"
                ? "From this computer's sign-in"
                : "From your sign-in in Kriya"}
            </p>
          ) : null}
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

/**
 * The sidebar's plan meters: Claude Code and Codex, each its mark inside rings of what is left of
 * the 5-hour (outside) and weekly (inside) windows. Readings come from this computer's own logins
 * (the desktop app reads them) and from the sign-ins in Kriya; whichever has numbers shows.
 */
export function PlanUsageRings({ userId, className }: { userId: string; className?: string }) {
  const cloud = useQuery(hubQueries.planUsage(userId))

  const computer = useQuery({
    queryKey: ["desktop", "planUsage"],
    queryFn: async () => (await desktopBridge()?.planUsage()) ?? [],
    refetchInterval: 5 * 60_000,
    staleTime: 2 * 60_000,
  })

  const now = useNow(60_000)

  const readings = mergePlanReadings(computer.data ?? [], cloud.data ?? [])

  return (
    <div
      className={cn(
        // A column, one ring above the other, in the expanded and the collapsed sidebar alike.
        "flex flex-col items-start gap-1 px-1 group-data-[collapsible=icon]:items-center",
        className,
      )}
    >
      {readings.map((reading) => (
        <UsageRing key={reading.engineId} reading={reading} now={now} />
      ))}
    </div>
  )
}
