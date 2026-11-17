interface CardWait<Answer> {
  register(resolve: (answer: Answer) => void): void
  schedule(): Promise<void>
  expire(): void
  remove(): void
}

/** Owns a card's waiter until answered, expiring the card if its setup fails. */
export async function waitForCard<Answer>(effects: CardWait<Answer>): Promise<Answer> {
  try {
    const answered = new Promise<Answer>((resolve) => effects.register(resolve))

    await effects.schedule()

    return await answered
  } catch (cause) {
    effects.expire()

    throw cause
  } finally {
    effects.remove()
  }
}
