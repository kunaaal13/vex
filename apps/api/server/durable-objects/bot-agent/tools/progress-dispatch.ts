/** Rechecks notification eligibility after asynchronous recipient preparation. */
export async function requestProgressPush<Recipient>(
  signal: AbortSignal,
  effects: {
    allowed(now: number): boolean
    prepare(): Promise<Recipient | null>
    claim(now: number): void
    send(recipient: Recipient): Promise<void>
  },
): Promise<boolean> {
  if (signal.aborted || !effects.allowed(Date.now())) return false

  const recipient = await effects.prepare()
  const now = Date.now()

  if (recipient === null || signal.aborted || !effects.allowed(now)) return false

  // Claim and start in the same synchronous segment so concurrent updates share the cooldown.
  effects.claim(now)

  try {
    await effects.send(recipient)

    return true
  } catch {
    return false
  }
}
