/** "just now", "4m ago", "2h ago", "3d ago": how long ago a past moment was. */
export function timeAgo(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))

  if (minutes < 1) return "just now"

  if (minutes < 60) return `${minutes}m ago`

  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h ago`

  return `${Math.round(minutes / (24 * 60))}d ago`
}

/** The exact moment, in the reader's locale, for the title behind a relative time. */
export function exactTime(at: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(at)
}
