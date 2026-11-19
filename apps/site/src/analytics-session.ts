import {
  ANALYTICS_SESSION_COOKIE,
  createAnalyticsSession,
  parseAnalyticsSession,
} from "@vex/core/analytics/session"

const STORAGE_KEY = "vex.analytics.session"
const IDLE_SECONDS = 30 * 60
const HANDOFF_PATHS = ["/sign-in", "/welcome"]

/** Selects this tab's active UUID before the recorder bundle finishes loading. */
export function startAnalyticsSession(): string {
  const now = Date.now()

  try {
    const stored = sessionStorage.getItem(STORAGE_KEY)

    if (stored) {
      const [value, touchedAt] = stored.split(":")
      const id = parseAnalyticsSession(value, now)
      const idleMs = now - Number(touchedAt)

      if (id && idleMs >= 0 && idleMs < IDLE_SECONDS * 1000) return id
    }
  } catch {
    // Session storage may be unavailable on this device.
  }

  return createAnalyticsSession(now, crypto.randomUUID())
}

/** Remembers capture in this tab and gives the two app entry points a short-lived session ID. */
export function rememberAnalyticsSession(value: string): void {
  const now = Date.now()
  const id = parseAnalyticsSession(value, now)

  if (!id) return

  try {
    sessionStorage.setItem(STORAGE_KEY, `${id}:${now}`)
  } catch {
    // A storage restriction only prevents reuse on the next page.
  }

  updateHandoffCookie(id, IDLE_SECONDS)
}

/** Removes the session handoff when site capture is disabled or the browser opts out. */
export function clearAnalyticsSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // A storage restriction already prevents reuse.
  }

  updateHandoffCookie("", 0)
}

function updateHandoffCookie(value: string, maxAge: number): void {
  if (!["https://tryvex.cc", "https://www.tryvex.cc"].includes(location.origin)) return

  try {
    for (const path of HANDOFF_PATHS) {
      document.cookie = `${ANALYTICS_SESSION_COOKIE}=${value}; Domain=tryvex.cc; Path=${path}; Max-Age=${maxAge}; Secure; SameSite=Lax`
    }
  } catch {
    // A blocked cookie only prevents cross-origin attribution.
  }
}
