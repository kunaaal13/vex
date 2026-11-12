/** How much of a plan window is left, as a colour band. */
export type UsageTone = "healthy" | "fair" | "low" | "critical"

/** The band for the percent left: over half is healthy; 10% or less is critical. */
export function usageTone(remainingPercent: number): UsageTone {
  if (remainingPercent <= 10) return "critical"

  if (remainingPercent <= 25) return "low"

  if (remainingPercent <= 50) return "fair"

  return "healthy"
}

/** When a window resets, in words: "in 2h 10m", "in 4d 3h", or "now". */
export function resetsIn(resetsAt: number | null, now: number): string | null {
  if (resetsAt === null) return null

  const minutes = Math.max(0, Math.round((resetsAt - now) / 60_000))

  if (minutes === 0) return "now"

  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60

  if (days > 0) return `in ${days}d ${hours}h`

  if (hours > 0) return `in ${hours}h ${rest}m`

  return `in ${rest}m`
}

/** The CLI engines with plan meters, in sidebar order. */
export const PLAN_ENGINES = ["claude-code", "codex"] as const

/** A plan reading's engine. */
export type PlanEngine = (typeof PLAN_ENGINES)[number]

/** A reading as the rings need it: status, plan and windows. */
export interface PlanReading {
  engineId: PlanEngine
  status: "ok" | "signed-out" | "stale" | "error"
  plan: string | null
  windows: { label: string; usedPercent: number; resetsAt: number | null }[]
  /** Other plan facts: extra usage spend, credit balance. */
  lines: { label: string; value: string }[]
  /** Where it came from: this computer's login, or the one signed in to Kriya. */
  source: "computer" | "cloud" | null
}

const STATUS_RANK: Record<PlanReading["status"], number> = {
  ok: 3,
  stale: 2,
  error: 1,
  "signed-out": 0,
}

/**
 * One reading per engine from this computer's logins and Kriya's: the one with numbers wins, this
 * computer's on a tie; an engine signed in nowhere is `signed-out`. Pure.
 */
export function mergePlanReadings(
  computer: readonly Omit<PlanReading, "source">[],
  cloud: readonly Omit<PlanReading, "source">[],
): PlanReading[] {
  return PLAN_ENGINES.map((engineId) => {
    const candidates = [
      ...computer
        .filter((entry) => entry.engineId === engineId)
        .map((entry) => ({ ...entry, source: "computer" as const })),
      ...cloud
        .filter((entry) => entry.engineId === engineId)
        .map((entry) => ({ ...entry, source: "cloud" as const })),
    ]

    const best = candidates.reduce<PlanReading | null>(
      (picked, entry) =>
        picked === null || STATUS_RANK[entry.status] > STATUS_RANK[picked.status] ? entry : picked,
      null,
    )

    if (best && best.status !== "signed-out") return best

    return { engineId, status: "signed-out", plan: null, windows: [], lines: [], source: null }
  })
}
