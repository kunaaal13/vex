type TurnOutcome = "done" | "error"

interface Finalization {
  settleMemory(): void
  reviewMemory(): void
  pause(): void
  reportFailure(): void
  release(): void
  end(outcome: TurnOutcome): void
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
      effects.pause()

      throw cause
    }

    return outcome
  } finally {
    effects.release()
  }
}
