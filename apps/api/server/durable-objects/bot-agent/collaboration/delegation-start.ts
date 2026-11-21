import { dispatchAfterPreparation } from "../tools/tool-outcome"

type DelegationStart = "sent" | "already_tracked" | "unconfirmed"

interface DelegationStartEffects<Recipient> {
  recorded(): boolean
  recipient(): Promise<Recipient>
  scheduleExpiry(now: number): Promise<void>
  record(now: number): boolean
  send(recipient: Recipient): Promise<void>
}

/** A prepared deadline bounds pending work, even when the recipient's reply was lost. */
export async function startDelegationOnce<Recipient>(
  signal: AbortSignal,
  effects: DelegationStartEffects<Recipient>,
): Promise<DelegationStart> {
  signal.throwIfAborted()

  if (effects.recorded()) return "already_tracked"

  return dispatchAfterPreparation(
    signal,
    async () => {
      try {
        const recipient = await effects.recipient()

        signal.throwIfAborted()
        const now = Date.now()

        await effects.scheduleExpiry(now)

        return { recipient, now }
      } catch {
        signal.throwIfAborted()

        throw new Error("Could not prepare the delegation. No new task was sent.")
      }
    },
    async ({ recipient, now }) => {
      // No await between recording and sending: a quick reply must have a source row to match.
      if (!effects.record(now)) return "already_tracked"

      try {
        await effects.send(recipient)

        return "sent"
      } catch {
        return "unconfirmed"
      }
    },
  )
}
