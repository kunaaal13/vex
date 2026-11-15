import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { motion, useReducedMotion } from "motion/react"
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react"
import { z } from "zod"

import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { useTimeout } from "@/shared/hooks/use-timeout"
import { desktopBridge } from "@/shared/lib/desktop"
import { type PlanEngine, type PlanReading, resetsIn } from "@/shared/lib/plan-usage"
import { EngineLogo } from "@/shared/ui/brand-logo"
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

type Window = PlanReading["windows"][number]

const remainingOf = (window: Window) => Math.ceil(100 - window.usedPercent)
const isCritical = (window: Window) => 100 - window.usedPercent <= 10

/** The 5-hour and weekly windows have a stable position in every ring. */
function ringWindows(reading: PlanReading): Window[] {
  return ["5h", "Weekly"].flatMap((label) =>
    reading.windows.filter((window) => window.label === label),
  )
}

/** The compact ring shows the plan with the most of its current window used. */
function primaryReading(readings: readonly PlanReading[]): PlanReading | undefined {
  return readings.toSorted((a, b) => {
    const used = (reading: PlanReading) => {
      const windows = ringWindows(reading)

      return Math.max(-1, ...windows.map((window) => window.usedPercent))
    }

    return used(b) - used(a)
  })[0]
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
                    "transition-[stroke-dasharray] duration-500 motion-reduce:transition-none",
                    isCritical(window) ? "stroke-red-500" : "stroke-foreground",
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
                  isCritical(window) ? "text-red-500" : "text-foreground",
                )}
              >
                {remainingOf(window)}% left
              </span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-foreground/15">
              <div
                className={cn(
                  "h-full rounded-full",
                  isCritical(window) ? "bg-red-500" : "bg-foreground",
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
  const reducedMotion = useReducedMotion()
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

  const trigger = primary ? (
    <button
      ref={triggerRef}
      type="button"
      aria-label={`${ENGINE_LABEL[primary.engineId]} usage: ${summary || "not available"}`}
      aria-expanded={expanded}
      aria-controls="sidebar-plan-usage"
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
      className="relative grid size-10 shrink-0 place-items-center rounded-lg text-foreground transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-reduce:transition-none"
    >
      <Rings reading={primary} />
    </button>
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
      <motion.div
        id="sidebar-plan-usage"
        ref={panelRef}
        inert={!expanded && !closing}
        initial={false}
        animate={{ height: expanded ? "auto" : 0 }}
        transition={reducedMotion ? { duration: 0 } : { type: "spring", duration: 0.3, bounce: 0 }}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse" && closing) {
            setClosing(false)
            setOpen(true)
          }
        }}
        onAnimationComplete={() => {
          if (!open) setClosing(false)
        }}
        className="flex flex-col justify-end overflow-hidden"
      >
        <motion.div
          initial={false}
          animate={{
            opacity: expanded ? 1 : 0,
            transform: expanded ? "translateY(0px)" : "translateY(6px)",
          }}
          transition={
            reducedMotion ? { duration: 0 } : { type: "spring", duration: 0.3, bounce: 0 }
          }
          className="shrink-0"
        >
          <section
            aria-label="Plan usage"
            className="max-h-[min(45vh,360px)] shrink-0 [scrollbar-width:none] overflow-y-auto px-4 pt-2 pb-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-foreground">Plan usage</span>
              <div className="flex items-center gap-2">
                <Link
                  to="/settings/engines"
                  onKeyDown={closeOnEscape}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Manage
                </Link>
                <button
                  type="button"
                  aria-label={pinned ? "Unpin usage" : "Pin usage"}
                  aria-pressed={pinned}
                  onKeyDown={closeOnEscape}
                  onClick={() => setPinned(!pinned)}
                  className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
                >
                  {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                </button>
              </div>
            </div>
            <div className="divide-y divide-sidebar-border/60">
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
        </motion.div>
      </motion.div>
    </div>
  )
}
