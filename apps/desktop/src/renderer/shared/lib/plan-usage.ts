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
