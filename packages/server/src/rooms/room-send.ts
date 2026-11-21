import type { AttachmentRef } from "@vex/core/attachments/schema"

/** Stores the user's message and the retry receipt together, then starts one reply round. */
export function acceptRoomSend(
  storage: DurableObjectStorage,
  input: { clientId: string; text: string; attachments: readonly AttachmentRef[]; at: number },
  effects: { busy(): string | null; startRound(): void; publish(): void },
): void {
  const admitted = storage.transactionSync(() => {
    const [seen] = storage.sql
      .exec("SELECT 1 FROM client_ids WHERE client_id = ?", input.clientId)
      .toArray()

    if (seen) return false

    const busy = effects.busy()

    if (busy) throw new Error(busy)

    storage.sql.exec("INSERT INTO client_ids (client_id) VALUES (?)", input.clientId)
    storage.sql.exec(
      `INSERT INTO messages (bot_id, name, text, at, failed, attachments, views)
       VALUES (NULL, 'User', ?, ?, 0, ?, NULL)`,
      input.text,
      input.at,
      input.attachments.length > 0 ? JSON.stringify(input.attachments) : null,
    )

    return true
  })

  if (!admitted) return

  effects.startRound()

  try {
    effects.publish()
  } catch {
    // The message is durable and the round was started; live publication is not acceptance.
    console.warn("Could not publish a committed room message")
  }
}
