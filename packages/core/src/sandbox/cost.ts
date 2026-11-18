/**
 * What an idle box costs, and what to do about it. One decision per call, with the reason.
 * Pure: the caller supplies the clock readings and the provider's card, so a table of cases
 * covers every path. Suspension is the default for anything idle, because a running idle box
 * bills while a suspended one usually does not.
 */

import { idlePolicy, type BoxClass } from "./spec"

/**
 * What a provider charges, in dollars. Storage bills whether the box runs or not. A suspended
 * rate of null means the provider does not publish one, so nothing proves that suspending saves.
 */
export interface RateCard {
  runningPerHour: number
  suspendedPerHour: number | null
  storagePerGbMonth: number
}

/** What to do with a box. */
export type BoxAction = "keep-running" | "suspend" | "destroy"

/** One decision and the fact that produced it. */
export interface CostDecision {
  action: BoxAction
  reason: string
}

/** The readings the decision needs: the class, the box's age and idle time, and its rates. */
export interface CostFacts {
  boxClass: BoxClass
  /** Milliseconds since the box was created. */
  ageMs: number
  /**
   * Milliseconds since Vex last used the box. A caller running a long job in the box has to keep
   * reporting activity, or the policy suspends it mid-job.
   */
  idleMs: number
  card: RateCard
}

/** A box created this recently is still booting, so no idle reading about it means anything yet. */
export const STARTUP_GRACE_MS = 120_000

/** "$0.015/h", without trailing zeros. */
function perHour(rate: number): string {
  return `$${rate.toFixed(3).replace(/\.?0+$/, "")}/h`
}

function minutes(ms: number): string {
  return `${Math.round(ms / 60_000)} min`
}

/** Keep, suspend or destroy this box, and why. Exactly one of the three. */
export function costDecision(facts: CostFacts): CostDecision {
  const { suspendAfterMs, destroyAfterMs } = idlePolicy(facts.boxClass)

  if (facts.ageMs < STARTUP_GRACE_MS)
    return {
      action: "keep-running",
      reason: `Box is ${minutes(facts.ageMs)} old, inside the startup grace.`,
    }

  if (destroyAfterMs !== null && facts.idleMs >= destroyAfterMs)
    return {
      action: "destroy",
      reason: `Idle ${minutes(facts.idleMs)}, past the ${minutes(destroyAfterMs)} destroy window of a ${facts.boxClass} box.`,
    }

  if (facts.idleMs < suspendAfterMs)
    return {
      action: "keep-running",
      reason: `Used ${minutes(facts.idleMs)} ago, inside the ${minutes(suspendAfterMs)} suspend window.`,
    }

  if (facts.card.suspendedPerHour === null)
    return {
      action: "keep-running",
      reason:
        "No suspended rate is published, so suspending is not known to save anything; confirm the rate first.",
    }

  if (facts.card.suspendedPerHour >= facts.card.runningPerHour)
    return {
      action: "keep-running",
      reason: `Suspending saves nothing: ${perHour(facts.card.suspendedPerHour)} suspended against ${perHour(facts.card.runningPerHour)} running.`,
    }

  return {
    action: "suspend",
    reason: `Idle ${minutes(facts.idleMs)}, so suspension saves ${perHour(facts.card.runningPerHour - facts.card.suspendedPerHour)} until it is used again.`,
  }
}
