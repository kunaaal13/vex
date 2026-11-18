/** The browser's IANA timezone; `UTC` when the runtime cannot name the zone it is in. */
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return "UTC"
  }
}
