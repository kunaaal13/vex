type TurnOutcome = "done" | "error"

/** A finished turn whose durable closure must be retried without rerunning its effects. */
export interface PendingClosure {
  turnId: number
  outcome: TurnOutcome
  endedAt: number
}

interface Finalization {
  settleMemory(): void
  reviewMemory(): void
  pause(): void
  reportFailure(): void
  release(): void
  end(outcome: TurnOutcome): void
  retainClosure(outcome: TurnOutcome): void
  publishPaused(): void
}

/** Settles memory before closing a turn, releasing runtime state even when persistence fails. */
export function finalizeTurn(
  outcome: TurnOutcome,
  review: boolean,
  effects: Finalization,
): TurnOutcome {
  try {
    try {
      effects.settleMemory()

      if (review) effects.reviewMemory()
    } catch {
      outcome = "error"
      effects.pause()

      try {
        effects.reportFailure()
      } catch {
        // Reporting must not prevent queue/notification bookkeeping after durable closure.
        console.warn("Could not report turn finalization failure")
      }
    }

    try {
      effects.end(outcome)
    } catch (cause) {
      effects.retainClosure(outcome)
      effects.pause()

      try {
        effects.publishPaused()
      } catch {
        // Keep the persistence cause visible even when queue publication also fails.
        console.warn("Could not publish paused queue after turn closure failure")
      }

      throw cause
    }

    return outcome
  } finally {
    effects.release()
  }
}
