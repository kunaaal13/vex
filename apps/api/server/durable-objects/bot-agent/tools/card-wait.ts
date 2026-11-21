interface CardWait<Answer> {
  register(resolve: (answer: Answer) => void): void
  schedule(): Promise<void>
  expire(): void
  remove(): void
}

/** Losing a cancellation race does not stop an in-flight alarm write. Fence every later step. */
export async function scheduleCardWait(
  signal: AbortSignal,
  steps: {
    expiryAlarm(): Promise<void>
    reminderAlarm(): Promise<void>
    open(): boolean
    announce(): void
  },
): Promise<void> {
  signal.throwIfAborted()
  await steps.expiryAlarm()
  signal.throwIfAborted()

  if (!steps.open()) return

  await steps.reminderAlarm()
  signal.throwIfAborted()

  if (steps.open()) steps.announce()
}

/** Owns a card's waiter until answered, expiring the card if its setup fails. */
export async function waitForCard<Answer>(
  effects: CardWait<Answer>,
  signal?: AbortSignal,
): Promise<Answer> {
  const stopped = new Error("This turn stopped while waiting for the card.")
  let abort: (() => void) | undefined

  try {
    if (signal?.aborted) throw stopped

    const answered = new Promise<Answer>((resolve) => effects.register(resolve))

    if (!signal) {
      await effects.schedule()

      return await answered
    }

    if (signal.aborted) throw stopped

    const cancellation = new Promise<never>((_, reject) => {
      abort = () => reject(stopped)
      signal.addEventListener("abort", abort, { once: true })
    })
    const scheduledAnswer = Promise.resolve()
      .then(() => {
        if (signal.aborted) throw stopped

        return effects.schedule()
      })
      .then(() => answered)

    const answer = await Promise.race([scheduledAnswer, cancellation])

    if (signal.aborted) throw stopped

    return answer
  } catch (cause) {
    try {
      effects.expire()
    } catch (expiry) {
      if (!signal?.aborted) throw expiry

      console.warn("Could not expire a card after its turn stopped")
    }

    throw signal?.aborted ? stopped : cause
  } finally {
    if (abort) signal?.removeEventListener("abort", abort)

    effects.remove()
  }
}
