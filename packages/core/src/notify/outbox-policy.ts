import type { NotificationSettings } from "@vex/core/protocol/notifications"
import { QuietHours } from "@vex/core/protocol/routines"
import { afterQuiet } from "@vex/core/routines/schedule"
import { isDefined } from "@vex/core/shared/guards"

import { PushNotice, type NoticeKind } from "./push-messages"

/** Bounded retries; an expired update never becomes a stale notification later. */
export const DELIVERY_ATTEMPTS = 3

/** A claimed delivery is someone's for this long; after it, a later drain may claim it again. */
export const LEASE_MS = 60_000

/** Wait before retrying a failed endpoint. */
export const RETRY_DELAY_MS = 30_000

/** Dedupe identities (and their delivery rows) are kept this long. */
export const NOTICE_RETENTION_MS = 60 * 24 * 60 * 60_000

/** Shape version of the `notice` JSON written today. Rows of any other version are `invalid`. */
export const NOTICE_VERSION = 1

/** Terminal and in-flight delivery states, as stored in `notification_deliveries.status`. */
export type DeliveryStatus =
  | "pending"
  | "sending"
  | "sent"
  | "gone"
  | "failed"
  | "suppressed"
  | "expired"
  | "invalid"

/** How a send attempt ended, from the push service or the pre-send recheck. */
export type DeliveryOutcome = "sent" | "gone" | "failed" | "suppressed"

/**
 * When a notice may go out under the user's quiet hours: `at` (now, or when they end), or `drop`
 * for a plain update, which is stale by morning. Alerts that need the user wait; the Settings test
 * always goes now.
 */
export interface DeliveryTiming {
  at: number
  drop: boolean
}

/** Stored quiet hours (JSON `{start, end}`), or null when unset or unreadable. */
export function parseQuietHours(json: string | null): QuietHours | null {
  if (json === null) return null

  try {
    return QuietHours.safeParse(JSON.parse(json)).data ?? null
  } catch {
    return null
  }
}

/**
 * What holds one notice beyond the user's quiet hours: `notBefore` (a snoozed commitment) until
 * then, and `quiet`, the commitment's own quiet hours on its own clock.
 */
export interface NoticeHold {
  notBefore?: number | null
  quiet?: { quietHours: QuietHours | null; timezone: string } | null
}

/**
 * The quiet-hours rule for one notice kind at `now`. A hold (`NoticeHold`) delays it further: the
 * notice goes at the first moment outside the user's and the commitment's quiet hours.
 */
export function deliveryTiming(
  kind: NoticeKind,
  now: number,
  settings: NotificationSettings | null,
  hold: NoticeHold = {},
): DeliveryTiming {
  const from = isDefined(hold.notBefore) && hold.notBefore > now ? hold.notBefore : now

  if (kind === "test") return { at: from, drop: false }

  const own = hold.quiet ?? null
  let at = from

  // Two windows can chain (one ends inside the other): step until neither holds it. Each step
  // jumps to a window's end, so a few rounds settle any pair of daily windows.
  for (let round = 0; round < 4; round += 1) {
    const afterUser = settings ? afterQuiet(at, settings.quietHours, settings.timezone) : at
    const next = own ? afterQuiet(afterUser, own.quietHours, own.timezone) : afterUser

    if (next === at) break

    at = next
  }

  if (at === from) return { at: from, drop: false }

  if (kind === "update") return { at: from, drop: true }

  return { at, drop: false }
}

/** What enqueueing records about a notice. */
export type EnqueueDecision = "app-open" | "no-subscriptions" | "quiet" | "deferred" | "queued"

/** The outcome of enqueueing: the decision, and whether delivery rows are written at all. */
export interface EnqueueOutcome {
  decision: EnqueueDecision
  deliver: boolean
}

/** What enqueueing records: the decision, and whether delivery rows are written at all. */
export function enqueueDecision(
  watching: boolean,
  kind: NoticeKind,
  endpoints: number,
  timing: DeliveryTiming,
  now: number,
): EnqueueOutcome {
  // The Settings test is sent even while the app is open: that is the point of it.
  if (watching && kind !== "test") return { decision: "app-open", deliver: false }

  if (endpoints === 0) return { decision: "no-subscriptions", deliver: false }

  if (timing.drop) return { decision: "quiet", deliver: false }

  return { decision: timing.at > now ? "deferred" : "queued", deliver: true }
}

/** Just before sending: an open app suppresses, a dropped subscription is gone, else send. */
export function deliveryAction(state: {
  watching: boolean
  kind: NoticeKind
  subscribed: boolean
}): "send" | "suppressed" | "gone" {
  if (state.watching && state.kind !== "test") return "suppressed"

  if (!state.subscribed) return "gone"

  return "send"
}

/** The stored status after an attempt: a failure with attempts left goes back to pending. */
export function statusAfter(outcome: DeliveryOutcome, attempt: number): DeliveryStatus {
  if (outcome === "failed" && attempt < DELIVERY_ATTEMPTS) return "pending"

  return outcome
}

/** Reads a stored notice; `null` for unknown versions or anything that no longer parses. */
export function readStoredNotice(json: string, version: number): PushNotice | null {
  if (version !== NOTICE_VERSION) return null

  try {
    return PushNotice.safeParse(JSON.parse(json)).data ?? null
  } catch {
    return null
  }
}

/**
 * When the next drain should run. `backstop` is set when a drain is about to run right away
 * anyway: the alarm then only recovers the work if that drain dies, so it waits one lease.
 */
export function nextDrainAt(due: number | null, now: number, backstop: boolean): number | null {
  if (due === null) return null

  return Math.max(due, backstop ? now + LEASE_MS : now)
}

/** A planned one-shot drain, as the scheduler reports it (`at` in epoch ms). */
export interface PlannedDrain {
  id: string
  at: number
  recurring: boolean
}

/** The drain reconciliation: scheduler ids to cancel, and when to schedule a new drain (`null`: none). */
export interface DrainPlan {
  cancel: string[]
  at: number | null
}

/**
 * Reconciles planned drains with the one wanted: keep one future drain no later than `wanted`,
 * cancel every other future or recurring one. A past one-shot is the drain running now; it is left
 * alone and the scheduler removes it.
 */
export function drainPlan(
  planned: readonly PlannedDrain[],
  wanted: number | null,
  now: number,
): DrainPlan {
  const recurring = planned.flatMap((drain) => (drain.recurring ? [drain.id] : []))

  const future = planned
    .filter((drain) => !drain.recurring && drain.at > now)
    .toSorted((a, b) => a.at - b.at)

  const keep = wanted === null ? undefined : future.find((drain) => drain.at <= wanted)

  const cancel = [...recurring, ...future.flatMap((drain) => (drain === keep ? [] : [drain.id]))]

  if (wanted === null || keep) return { cancel, at: null }

  return { cancel, at: wanted }
}
