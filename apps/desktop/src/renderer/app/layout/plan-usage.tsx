import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react"
import { z } from "zod"

import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { useTimeout } from "@/shared/hooks/use-timeout"
import { desktopBridge } from "@/shared/lib/desktop"
import { type PlanEngine, type PlanReading, resetsIn } from "@/shared/lib/plan-usage"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { IconButton } from "@/shared/ui/icon-button"
import { Pin, PinOff, TriangleAlert } from "@/shared/ui/icons"
import { useSidebar } from "@/shared/ui/sidebar"

const ENGINE_LABEL: Record<PlanEngine, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
}

const STATUS_NOTICE: Partial<Record<PlanReading["status"], string>> = {
  stale: "Sign-in expired. It renews the next time the CLI runs.",
  error: "Usage is unavailable. Vex will try again shortly.",
}

const SINGLE = { size: 30, stroke: 2.5, box: "size-7.5", icon: "size-3.5" }
const DOUBLE = { size: 34, stroke: 2.25, box: "size-8.5", icon: "size-3" }
const RING_SPACING = 4.5
const PIN_SCHEMA = z.boolean()

/** The sidebar's own sheet motion: the panel's height and its content fade ride one transition. */
const PANEL_MOTION = "duration-(--motion-sheet) ease-sheet motion-reduce:transition-none"

type Window = PlanReading["windows"][number]

const remainingOf = (window: Window) => Math.ceil(100 - window.usedPercent)
const isCritical = (window: Window) => 100 - window.usedPercent <= 10

/** The 5-hour and weekly windows have a stable position in every ring. */
function ringWindows(reading: PlanReading): Window[] {
  return ["5h", "Weekly"].flatMap((label) =>
    reading.windows.filter((window) => window.label === label),
  )
}

/** The most of a ring window a plan has used, or -1 when it shows none. */
function mostUsed(reading: PlanReading): number {
  return Math.max(-1, ...ringWindows(reading).map((window) => window.usedPercent))
}

/** The compact ring shows the plan with the most of its current window used. */
function primaryReading(readings: readonly PlanReading[]): PlanReading | undefined {
  return readings.toSorted((a, b) => mostUsed(b) - mostUsed(a))[0]
}

function Rings({ reading }: { reading: PlanReading }) {
  const windows = ringWindows(reading)
  const ring = windows.length > 1 ? DOUBLE : SINGLE
  const outer = (ring.size - ring.stroke) / 2
  const tracks = windows.length ? windows : [null]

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
          const remaining = window ? 100 - window.usedPercent : 0

          return (
            <g key={window?.label ?? "empty"}>
              <circle
                cx={ring.size / 2}
                cy={ring.size / 2}
                r={radius}
                strokeWidth={ring.stroke}
                className="stroke-current opacity-20"
              />
              {remaining > 0 && window ? (
                <circle
                  cx={ring.size / 2}
                  cy={ring.size / 2}
                  r={radius}
                  strokeWidth={ring.stroke}
                  strokeLinecap="round"
                  pathLength={100}
                  strokeDasharray={`${remaining} 100`}
                  className={cn(
                    "transition-[stroke-dasharray] duration-500 ease-out motion-reduce:transition-none",
                    isCritical(window) ? "stroke-destructive" : "stroke-foreground",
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

function UsageDetails({ reading, now }: { reading: PlanReading; now: number }) {
  const notice = STATUS_NOTICE[reading.status]

  return (
    <div className="grid gap-3 py-3">
      <div className="flex items-center gap-2">
        <EngineLogo engine={reading.engineId} className="size-4 shrink-0 text-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {ENGINE_LABEL[reading.engineId]}
        </span>
        <span className="text-xs text-muted-foreground">
          {reading.source === "computer" ? "This computer" : "Vex sign-in"}
        </span>
      </div>
      {notice ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          {notice}
        </p>
      ) : null}
      {reading.windows.map((window) => {
        const reset = resetsIn(window.resetsAt, now)

        return (
          <div key={window.label} className="grid gap-1.5 text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-muted-foreground">{window.label}</span>
              <span
                className={cn(
                  "tabular-nums",
                  isCritical(window) ? "text-destructive" : "text-foreground",
                )}
              >
                {remainingOf(window)}% left
              </span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-track">
              <div
                className={cn(
                  "h-full rounded-full",
                  isCritical(window) ? "bg-destructive" : "bg-foreground",
                )}
                style={{ width: `${remainingOf(window)}%` }}
              />
            </div>
            {reset ? <span className="text-muted-foreground">Resets {reset}</span> : null}
          </div>
        )
      })}
      {reading.lines.map((line) => (
        <div key={line.label} className="flex justify-between gap-3 text-xs">
          <span className="text-muted-foreground">{line.label}</span>
          <span className="text-foreground tabular-nums">{line.value}</span>
        </div>
      ))}
    </div>
  )
}

/** Shows plan details within the sidebar, above its account row. */
export function PlanUsage({
  userId,
  children,
}: {
  userId: string
  children: (trigger: ReactNode) => ReactNode
}) {
  const cloud = useQuery(hubQueries.planUsage(userId))
  const computer = useQuery({
    queryKey: ["desktop", "planUsage"],
    queryFn: async () => (await desktopBridge()?.planUsage()) ?? [],
    refetchInterval: 5 * 60_000,
    staleTime: 2 * 60_000,
  })
  const now = useNow(60_000)
  const { state, isMobile, setOpen: setSidebarOpen } = useSidebar()
  const [pinned, setPinned] = useStoredState(`vex-plan-usage-pinned:${userId}`, PIN_SCHEMA, false)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const readings: PlanReading[] = [
    ...(computer.data ?? []).flatMap((reading) =>
      reading.status === "signed-out" ? [] : [{ ...reading, source: "computer" as const }],
    ),
    ...(cloud.data ?? []).flatMap((reading) =>
      reading.status === "signed-out" ? [] : [{ ...reading, source: "cloud" as const }],
    ),
  ]
  const primary = primaryReading(readings)
  const expanded = Boolean(primary) && (pinned || open) && (state === "expanded" || isMobile)
  const summary = primary
    ? ringWindows(primary)
        .map((window) => `${window.label} ${remainingOf(window)}% left`)
        .join(", ")
    : ""

  useTimeout(
    () => {
      const focused = document.activeElement
      const keyboardFocus = focused?.matches(":focus-visible")
      const withinUsage = focused === triggerRef.current || panelRef.current?.contains(focused)

      if (!keyboardFocus || !withinUsage) setOpen(false)
    },
    closing ? 300 : null,
  )
  useTimeout(() => setClosing(false), closing && !open ? 350 : null)

  function closeOnEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return

    triggerRef.current?.focus()
    setOpen(false)
    setClosing(false)
  }

  // A Button, not an IconButton: hovering opens the panel itself, so a tooltip would only cover it.
  const trigger = primary ? (
    <Button
      ref={triggerRef}
      variant="ghost"
      size="icon-lg"
      aria-label={`${ENGINE_LABEL[primary.engineId]} usage: ${summary || "not available"}`}
      aria-expanded={expanded}
      aria-controls="sidebar-plan-usage"
      data-analytics-action="click_plan_usage"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse" && state === "expanded") {
          setClosing(false)
          setOpen(true)
        }
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) setOpen(true)
      }}
      onKeyDown={closeOnEscape}
      onClick={() => {
        if (state === "collapsed" && !isMobile) {
          setSidebarOpen(true)
          setOpen(true)
        } else {
          setOpen(!open)
        }
      }}
      className="size-10 rounded-lg text-foreground hover:bg-sidebar-accent hover:text-foreground sm:size-10 [&_svg]:mx-0 [&_svg:not([class*='opacity-'])]:opacity-100"
    >
      <Rings reading={primary} />
    </Button>
  ) : null

  return (
    <div
      className="flex shrink-0 flex-col-reverse"
      onPointerEnter={(event) => {
        const target = document.elementFromPoint(event.clientX, event.clientY)
        const withinUsage =
          triggerRef.current?.contains(target) || panelRef.current?.contains(target)

        if (event.pointerType === "mouse" && closing && withinUsage) {
          setOpen(true)
          setClosing(false)
        }
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && open) setClosing(true)
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false)
          setClosing(false)
        }
      }}
    >
      {children(trigger)}
      {/* The row animates 0fr → 1fr so the panel opens to its own content height without JS. */}
      <div
        id="sidebar-plan-usage"
        ref={panelRef}
        inert={!expanded && !closing}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse" && closing) {
            setClosing(false)
            setOpen(true)
          }
        }}
        className={cn(
          "grid transition-[grid-template-rows]",
          PANEL_MOTION,
          expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div
          className={cn(
            "flex min-h-0 flex-col justify-end overflow-hidden transition-[opacity,translate]",
            PANEL_MOTION,
            expanded ? "opacity-100 translate-y-0" : "opacity-0 translate-y-1.5",
          )}
        >
          <section
            aria-label="Plan usage"
            className="max-h-[min(45vh,360px)] shrink-0 overflow-y-auto px-4 pt-2 pb-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-foreground">Plan usage</span>
              <div className="flex items-center gap-2">
                <Link
                  to="/settings/models"
                  onKeyDown={closeOnEscape}
                  className="rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:focus-ring"
                >
                  Manage
                </Link>
                <IconButton
                  label={pinned ? "Unpin usage" : "Pin usage"}
                  aria-pressed={pinned}
                  onKeyDown={closeOnEscape}
                  onClick={() => setPinned(!pinned)}
                  className="hover:bg-sidebar-accent"
                >
                  {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                </IconButton>
              </div>
            </div>
            <div className="divide-y divide-sidebar-border">
              {(primary ? [primary, ...readings.filter((reading) => reading !== primary)] : []).map(
                (reading) => (
                  <UsageDetails
                    key={`${reading.engineId}-${reading.source}`}
                    reading={reading}
                    now={now}
                  />
                ),
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
