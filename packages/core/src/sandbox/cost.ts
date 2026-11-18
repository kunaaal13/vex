/**
 * What an idle box costs, and what to do about it. One decision per call, with the reason.
 * Pure: the caller supplies the clock readings, its leases on the box and the provider's card, so
 * a table of cases covers every path. Suspension is the default for anything quiet, because a
 * running idle box bills while a suspended one usually does not. Reclaiming a box is not: it needs
 * a job exit newer than the newest lease began, and a box already observed suspended.
 */

import { idlePolicy, type BoxClass, type BoxState } from "./spec"

/**
 * What a provider charges, in dollars. Storage bills whether the box runs or not. A null rate means
 * the provider does not publish it, so nothing built on that rate proves anything.
 */
export interface RateCard {
  runningPerHour: number
  suspendedPerHour: number | null
  storagePerGbMonth: number | null
}

/** What to do with a box. */
export type BoxAction = "keep-running" | "suspend" | "destroy"

/** A job's claim on the box: it began at `sinceMs` and ends at `untilMs` unless the caller renews it. */
export interface Lease {
  sinceMs: number
  untilMs: number
}

/** One decision and the fact that produced it. */
export interface CostDecision {
  action: BoxAction
  reason: string
}

/** The readings the decision needs: the clock, the caller's leases, the box and its rates. */
export interface CostFacts {
  boxClass: BoxClass
  /** Epoch milliseconds of this reading. */
  nowMs: number
  /** Epoch milliseconds the box was created. */
  createdAtMs: number
  /**
   * The newest lease on the box, or null when no work was ever started in it. A lease still running
   * keeps the box; a lease that lapsed is not evidence of anything on its own.
   */
  lease: Lease | null
  /**
   * Epoch milliseconds a job in the box was last seen to exit, or null when none was. This is the
   * only positive signal that nothing is running, and it counts only when it is newer than the
   * start of the newest lease: an exit from an earlier job says nothing about this one.
   */
  finishedAtMs: number | null
  /** What the provider says the box is doing now. A destroy needs it suspended. */
  state: BoxState
  /** The box's disk, so a destroy can name the storage it stops billing. */
  diskGb: number
  /** The provider's rates, or null when none are known. */
  card: RateCard | null
}

/** A box created this recently is still booting, so no idle reading about it means anything yet. */
export const STARTUP_GRACE_MS = 120_000

/** "$0.015/h", without trailing zeros. */
function perHour(rate: number): string {
  return `$${rate.toFixed(3).replace(/\.?0+$/, "")}/h`
}

function perMonth(amount: number): string {
  return `$${amount.toFixed(2)}/mo`
}

function minutes(ms: number): string {
  return `${Math.round(ms / 60_000)} min`
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * When the box last became known to be doing nothing, or null when nothing proves it is. A job that
 * exits inside its own lease is the normal case, so the exit is compared against the lease start
 * and never its end.
 */
function quietSinceMs(facts: CostFacts): number | null {
  if (facts.finishedAtMs === null) return facts.lease === null ? facts.createdAtMs : null

  if (facts.lease !== null && facts.finishedAtMs < facts.lease.sinceMs) return null

  return facts.finishedAtMs
}

/** What a destroy stops paying for, when the card names a storage rate. */
function storageSaving(facts: CostFacts): string {
  const monthly = facts.card?.storagePerGbMonth

  if (monthly === null || monthly === undefined) return "its disk billing"

  return `${perMonth(monthly * facts.diskGb)} of disk`
}

/** Keep, suspend or destroy this box, and why. Exactly one of the three. */
export function costDecision(facts: CostFacts): CostDecision {
  const { suspendAfterMs, destroyAfterMs } = idlePolicy(facts.boxClass)
  const ageMs = clamp(facts.nowMs - facts.createdAtMs, 0, Number.MAX_SAFE_INTEGER)

  if (facts.state === "gone")
    return { action: "keep-running", reason: "The box is already gone, so nothing is left to do." }

  if (ageMs < STARTUP_GRACE_MS)
    return {
      action: "keep-running",
      reason: `Box is ${minutes(ageMs)} old, inside the startup grace.`,
    }

  if (facts.lease !== null && facts.nowMs < facts.lease.untilMs)
    return {
      action: "keep-running",
      reason: `A job holds a lease on the box until ${new Date(facts.lease.untilMs).toISOString()}.`,
    }

  const quietSince = quietSinceMs(facts)

  if (quietSince === null)
    return {
      action: "keep-running",
      reason: "The newest lease has no job exit after it began, so nothing proves the box is idle.",
    }

  const quietMs = clamp(facts.nowMs - quietSince, 0, ageMs)
  const pastDestroy = destroyAfterMs !== null && quietMs >= destroyAfterMs

  if (pastDestroy && facts.state === "suspended")
    return {
      action: "destroy",
      reason: `Quiet ${minutes(quietMs)} with no job in flight and the box suspended, past the ${minutes(destroyAfterMs)} destroy window of a ${facts.boxClass} box; destroying stops ${storageSaving(facts)}.`,
    }

  if (quietMs < suspendAfterMs)
    return {
      action: "keep-running",
      reason: `Quiet ${minutes(quietMs)}, inside the ${minutes(suspendAfterMs)} suspend window.`,
    }

  if (facts.card === null)
    return {
      action: "keep-running",
      reason: "No rate card is known for this provider, so no saving is proven either way.",
    }

  if (facts.card.suspendedPerHour === null)
    return {
      action: "keep-running",
      reason: pastDestroy
        ? `Quiet ${minutes(quietMs)}, past the ${minutes(destroyAfterMs ?? 0)} destroy window, but the provider publishes no suspended rate and a destroy needs the box suspended first. Confirm the rate.`
        : "No suspended rate is published, so suspending is not known to save anything; confirm the rate first.",
    }

  if (facts.card.suspendedPerHour >= facts.card.runningPerHour)
    return {
      action: "keep-running",
      reason: `Suspending saves nothing: ${perHour(facts.card.suspendedPerHour)} suspended against ${perHour(facts.card.runningPerHour)} running.`,
    }

  return {
    action: "suspend",
    reason: `Quiet ${minutes(quietMs)}, so suspension saves ${perHour(facts.card.runningPerHour - facts.card.suspendedPerHour)} until it is used again.`,
  }
}
