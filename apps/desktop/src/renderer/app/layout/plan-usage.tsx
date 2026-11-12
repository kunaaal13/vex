import type { PlanUsage, PlanWindow } from "@kriyabot/protocol/plan-usage"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"

import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { resetsIn, type UsageTone, usageTone } from "@/shared/lib/plan-usage"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

const ENGINE_LABEL: Record<PlanUsage["engineId"], string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
}

const TONE_STROKE: Record<UsageTone, string> = {
  healthy: "stroke-emerald-500",
  fair: "stroke-yellow-500",
  low: "stroke-orange-500",
  critical: "stroke-red-500",
}

const TONE_DOT: Record<UsageTone, string> = {
  healthy: "bg-emerald-500",
  fair: "bg-yellow-500",
  low: "bg-orange-500",
  critical: "bg-red-500",
}

/** Ring geometry inside a 32px button: the 5-hour window outside, the week inside. */
const RING = { size: 30, stroke: 2.25, gap: 4.5 }

/** What a usage read that has no numbers means, in words. */
const STATUS_TEXT: Partial<Record<PlanUsage["status"], string>> = {
  stale: "The sign-in renews on this engine's next cloud turn; usage shows after that.",
  error: "Could not read usage just now. It tries again in a few minutes.",
}

/** The 5-hour and weekly windows, the two the rings show. */
function ringWindows(usage: PlanUsage): PlanWindow[] {
  return usage.windows.filter((window) => window.label === "5h" || window.label === "Weekly")
}

/** One engine: its mark inside rings of what is left (5-hour outside, week inside). */
function UsageRing({ usage, now }: { usage: PlanUsage; now: number }) {
  const windows = ringWindows(usage)
  const label = ENGINE_LABEL[usage.engineId]
  const left = (window: PlanWindow) => Math.round(100 - window.usedPercent)
  const summary = windows.map((window) => `${window.label} ${left(window)}% left`).join(", ")

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/settings/engines"
            aria-label={`${label} plan: ${summary || "usage unavailable"}`}
            className="relative grid size-8 place-items-center rounded-md transition-colors hover:bg-sidebar-accent"
          />
        }
      >
        <svg
          viewBox={`0 0 ${RING.size} ${RING.size}`}
          className="size-7.5 -rotate-90"
          fill="none"
          aria-hidden="true"
        >
          {(windows.length > 0 ? windows : [null]).map((window, index) => {
            const radius = (RING.size - RING.stroke) / 2 - index * RING.gap
            const remaining = window ? left(window) : 0

            return (
              <g key={window?.label ?? "empty"}>
                <circle
                  cx={RING.size / 2}
                  cy={RING.size / 2}
                  r={radius}
                  strokeWidth={RING.stroke}
                  className="stroke-current text-muted-foreground opacity-20"
                />
                {remaining > 0 ? (
                  <circle
                    cx={RING.size / 2}
                    cy={RING.size / 2}
                    r={radius}
                    strokeWidth={RING.stroke}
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
          engine={usage.engineId}
          className={cn("absolute size-3", usage.status !== "ok" && "opacity-50")}
        />
      </TooltipTrigger>
      <TooltipContent side="right" align="end" className="grid max-w-64 gap-1.5 p-2.5">
        <span className="flex items-center justify-between gap-3">
          <span className="font-medium text-foreground">{label}</span>
          {usage.plan ? (
            <span className="text-muted-foreground capitalize">{usage.plan}</span>
          ) : null}
        </span>
        {usage.windows.map((window) => {
          const remaining = left(window)
          const reset = resetsIn(window.resetsAt, now)

          return (
            <span key={window.label} className="flex items-center gap-2 text-muted-foreground">
              <span
                className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[usageTone(remaining)])}
                aria-hidden="true"
              />
              <span className="text-foreground">{window.label}</span>
              <span>{remaining}% left</span>
              {reset ? <span className="ml-auto">resets {reset}</span> : null}
            </span>
          )
        })}
        {STATUS_TEXT[usage.status] ? (
          <span className="text-muted-foreground">{STATUS_TEXT[usage.status]}</span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * The sidebar's plan meters: one ring per subscription CLI signed in to Kriya (Claude Code,
 * Codex), showing how much of the 5-hour and weekly windows is left. Hover for every limit; click
 * for Settings → Engines. Engines without a sign-in show nothing.
 */
export function PlanUsageRings({ userId, className }: { userId: string; className?: string }) {
  const usage = useQuery(hubQueries.planUsage(userId))
  const now = useNow(60_000)

  const shown = (usage.data ?? []).filter((entry) => entry.status !== "signed-out")

  if (shown.length === 0) return null

  return (
    <div
      className={cn(
        "flex items-center gap-1 px-1 group-data-[collapsible=icon]:flex-col",
        className,
      )}
    >
      {shown.map((entry) => (
        <UsageRing key={entry.engineId} usage={entry} now={now} />
      ))}
    </div>
  )
}
