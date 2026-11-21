import { isString } from "../utils/guards"

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_SESSION_MS = 24 * 60 * 60 * 1000

/** The first-party cookie that carries a site session to web sign-in and buyer welcome. */
export const ANALYTICS_SESSION_COOKIE = "vex_analytics_session"

/** Accepts a UUIDv7 whose timestamp fits the current analytics session window. */
export function parseAnalyticsSession(value: unknown, now: number): string | undefined {
  if (!isString(value) || !SESSION_ID.test(value)) return undefined

  const startedAt = Number.parseInt(value.slice(0, 8) + value.slice(9, 13), 16)

  if (startedAt > now || now - startedAt >= MAX_SESSION_MS) return undefined

  return value.toLowerCase()
}

/** Builds a UUIDv7 using the current timestamp and the last 74 random bits of a random UUIDv4. */
export function createAnalyticsSession(now: number, randomUuid: string): string {
  const stamp = now.toString(16).padStart(12, "0")

  return `${stamp.slice(0, 8)}-${stamp.slice(8)}-7${randomUuid.slice(15)}`
}
