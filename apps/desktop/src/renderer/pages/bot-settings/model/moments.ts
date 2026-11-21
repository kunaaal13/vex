// Past moments in words: relative to now ("5 min. ago"), with the full moment in the reader's
// locale for a tooltip, so a "last seen" or "last run" never reads as a bare timestamp.

/** A full moment for a tooltip. */
const FULL = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" })

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** The full moment for a tooltip, in the reader's clock. */
export function fullTime(at: number): string {
  return FULL.format(at)
}

/** A past moment relative to now ("5 min. ago", "yesterday", "3 days ago"). */
export function timeAgo(at: number, now = Date.now()): string {
  const elapsed = Math.max(0, now - at)

  if (elapsed < MINUTE_MS) return "just now"

  if (elapsed < HOUR_MS) return RELATIVE.format(-Math.floor(elapsed / MINUTE_MS), "minute")

  if (elapsed < DAY_MS) return RELATIVE.format(-Math.floor(elapsed / HOUR_MS), "hour")

  return RELATIVE.format(-Math.floor(elapsed / DAY_MS), "day")
}
