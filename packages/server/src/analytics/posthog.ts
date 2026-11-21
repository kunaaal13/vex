import { parseAnalyticsSession } from "@vex/core/analytics/session"
import { z } from "zod"

import { fromBase64Url, hmacSignature } from "../auth/hmac"

/** Configuration shared by the site and app Workers. */
export interface PosthogEnv {
  POSTHOG_PROJECT_TOKEN?: string
  POSTHOG_IDENTITY_SECRET?: string
  POSTHOG_REGION?: string
  POSTHOG_REPLAY_ENABLED?: string
}

/** Completed product operations counted without recording their inputs or outputs. */
export type ProductFeature =
  | "bot_created"
  | "project_created"
  | "room_created"
  | "routine_created"
  | "template_installed"

interface PosthogEvent {
  event:
    | "vex_waitlist_joined"
    | "vex_buyer_invited"
    | "vex_signed_in"
    | "vex_feature_used"
    | "vex_turn_closed"
    | "$identify"
  uuid: string
  distinct_id: string
  timestamp: string
  session_id?: string | undefined
  options: { process_person_profile: boolean; disable_skew_correction?: true }
  properties: {
    $geoip_disable: true
    $anon_distinct_id?: string
    surface?: "web" | "desktop"
    outcome?: string
    duration_ms?: number
    feature?: ProductFeature
  }
}

const CaptureResponse = z.object({
  results: z.record(z.string(), z.object({ result: z.string() })),
})

const RETRYABLE_CAPTURE_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504])
const MAX_CAPTURE_RETRY_DELAY_MS = 5000

/** Whether product events can be sent without exposing a raw identifier. */
export function posthogEnabled(env: PosthogEnv): boolean {
  return Boolean(env.POSTHOG_PROJECT_TOKEN?.trim() && env.POSTHOG_IDENTITY_SECRET?.trim())
}

/** The browser receives only the public capture token, and only when replay is enabled. */
export function posthogBrowserConfig(env: PosthogEnv) {
  const token = env.POSTHOG_PROJECT_TOKEN?.trim()

  if (env.POSTHOG_REPLAY_ENABLED !== "1" || !token?.startsWith("phc_")) return null

  const host = env.POSTHOG_REGION === "eu" ? "https://eu.i.posthog.com" : "https://us.i.posthog.com"

  return { token, host }
}

/** Accepts a browser handoff only for eligible capture and a current analytics session. */
export function browserAnalyticsSession(
  env: PosthogEnv,
  request: Request,
  value: unknown,
): string | undefined {
  if (!posthogBrowserConfig(env)) return undefined

  if (request.headers.get("Sec-GPC") === "1" || request.headers.get("DNT") === "1") return undefined

  return parseAnalyticsSession(value, Date.now())
}

/** Gives the signed-in client the same pseudonymous ID used by the Worker. */
export async function posthogAccountConfig(env: PosthogEnv, userId: string) {
  const browser = posthogBrowserConfig(env)
  const secret = env.POSTHOG_IDENTITY_SECRET?.trim()

  if (!browser || !secret) return null

  return { ...browser, distinctId: await analyticsId(secret, "account", userId) }
}

function analyticsId(secret: string, kind: "account" | "waitlist", value: string): Promise<string> {
  return hmacSignature(secret, `posthog:${kind}:${value}`)
}

function waitlistId(secret: string, email: string): Promise<string> {
  return analyticsId(secret, "waitlist", email.trim().toLowerCase())
}

async function waitForCaptureRetry(retryAfter: string | null = null): Promise<boolean> {
  const seconds = Number(retryAfter)
  const requestedDelay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(retryAfter ?? "") - Date.now()
  const delay = Math.max(1000 + Math.random() * 250, requestedDelay || 0)

  if (delay > MAX_CAPTURE_RETRY_DELAY_MS) return false

  await new Promise<void>((resolve) => setTimeout(resolve, delay))

  return true
}

async function capture(
  env: PosthogEnv,
  build: (secret: string) => Promise<PosthogEvent[]>,
  maxAttempts = 1,
): Promise<void> {
  const token = env.POSTHOG_PROJECT_TOKEN?.trim()
  const secret = env.POSTHOG_IDENTITY_SECRET?.trim()

  if (!token || !secret) return

  try {
    let batch = await build(secret)
    const region = env.POSTHOG_REGION === "eu" ? "eu" : "us"
    const createdAt = new Date().toISOString()
    const requestId = crypto.randomUUID()

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let response: Response

      try {
        response = await fetch(`https://${region}.i.posthog.com/i/v1/analytics/events`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "User-Agent": "vex-worker/1.0",
            "PostHog-Sdk-Info": "vex-worker/1.0",
            "PostHog-Request-Id": requestId,
            "PostHog-Attempt": String(attempt),
            "PostHog-Request-Timestamp": new Date().toISOString(),
          },
          body: JSON.stringify({ created_at: createdAt, batch }),
          signal: AbortSignal.timeout(3000),
        })
      } catch (cause) {
        if (attempt === maxAttempts) throw cause

        await waitForCaptureRetry()
        continue
      }

      if (!response.ok) {
        if (attempt < maxAttempts && RETRYABLE_CAPTURE_STATUSES.has(response.status)) {
          const retry = await waitForCaptureRetry(response.headers.get("Retry-After"))

          if (retry) continue
        }

        console.warn("posthog capture rejected", response.status)

        return
      }

      const { results } = CaptureResponse.parse(await response.json())

      batch = batch.filter((event) => {
        const result = results[event.uuid]?.result

        if (result === "retry" && attempt < maxAttempts) return true

        if (result !== "ok") console.warn("posthog capture issue", event.event)

        return false
      })

      if (batch.length === 0) return

      await waitForCaptureRetry()
    }
  } catch {
    console.warn("posthog capture failed")
  }
}

/** Counts a new waitlist entry without sending its address to PostHog. */
export function trackWaitlistSignup(
  env: PosthogEnv,
  email: string,
  at: number,
  sessionId?: string,
): Promise<void> {
  return capture(
    env,
    async (secret) => [
      {
        event: "vex_waitlist_joined",
        uuid: crypto.randomUUID(),
        distinct_id: await waitlistId(secret, email),
        session_id: sessionId,
        timestamp: new Date(at).toISOString(),
        // Keep the timestamp fixed when a capture request is retried.
        options: { process_person_profile: false, disable_skew_correction: true },
        properties: { $geoip_disable: true },
      },
    ],
    2,
  )
}

/** Counts a recorded WorkOS buyer invite on the same pseudonym as the waitlist. */
export function trackBuyerInvite(
  env: PosthogEnv,
  email: string,
  invitationId: string,
  at: number,
  sessionId?: string,
): Promise<void> {
  return capture(env, async (secret) => [
    {
      event: "vex_buyer_invited",
      uuid: await eventUuid(secret, `posthog:buyer-invite:${invitationId}`),
      distinct_id: await waitlistId(secret, email),
      session_id: parseAnalyticsSession(sessionId, at),
      timestamp: new Date(at).toISOString(),
      options: { process_person_profile: false },
      properties: { $geoip_disable: true },
    },
  ])
}

/** Counts a completed feature operation on the signed-in account's pseudonym. */
export function trackProductFeature(
  env: PosthogEnv,
  userId: string,
  feature: ProductFeature,
): Promise<void> {
  const at = new Date().toISOString()

  return capture(env, async (secret) => [
    {
      event: "vex_feature_used",
      uuid: crypto.randomUUID(),
      distinct_id: await analyticsId(secret, "account", userId),
      timestamp: at,
      options: { process_person_profile: false },
      properties: { $geoip_disable: true, feature },
    },
  ])
}

/** Links the waitlist identifier only after a verified sign-in succeeds. */
export function trackSignIn(
  env: PosthogEnv,
  signIn: {
    userId: string
    verifiedEmail?: string | undefined
    sessionId?: string | undefined
    at: number
    surface: "web" | "desktop"
  },
): Promise<void> {
  return capture(env, async (secret) => {
    const distinctId = await analyticsId(secret, "account", signIn.userId)
    const timestamp = new Date(signIn.at).toISOString()
    const batch: PosthogEvent[] = []

    if (signIn.verifiedEmail) {
      batch.push({
        event: "$identify",
        uuid: crypto.randomUUID(),
        distinct_id: distinctId,
        timestamp,
        options: { process_person_profile: true },
        properties: {
          $geoip_disable: true,
          $anon_distinct_id: await waitlistId(secret, signIn.verifiedEmail),
        },
      })
    }

    batch.push({
      event: "vex_signed_in",
      uuid: crypto.randomUUID(),
      distinct_id: distinctId,
      session_id: parseAnalyticsSession(signIn.sessionId, signIn.at),
      timestamp,
      options: { process_person_profile: false },
      properties: { $geoip_disable: true, surface: signIn.surface },
    })

    return batch
  })
}

interface TrackedTurn {
  userId: string
  botId: number
  turnId: number
  startedAt: number
  endedAt: number
  outcome: string
}

async function eventUuid(secret: string, key: string): Promise<string> {
  const digest = fromBase64Url(await hmacSignature(secret, key))
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("")

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`
}

/** Captures a closed turn with a stable event ID even if closure was retried. */
export function trackClosedTurn(env: PosthogEnv, turn: TrackedTurn): Promise<void> {
  return capture(env, async (secret) => {
    const key = JSON.stringify([turn.userId, turn.botId, turn.turnId, turn.startedAt])
    const uuid = await eventUuid(secret, `posthog:turn:${key}`)

    return [
      {
        event: "vex_turn_closed",
        uuid,
        distinct_id: await analyticsId(secret, "account", turn.userId),
        timestamp: new Date(turn.endedAt).toISOString(),
        options: { process_person_profile: false },
        properties: {
          $geoip_disable: true,
          outcome: turn.outcome,
          duration_ms: Math.max(0, turn.endedAt - turn.startedAt),
        },
      },
    ]
  })
}
