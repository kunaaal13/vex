import { socketError } from "@vex/core/protocol/socket-error"
import { REQUEST_SECRET } from "@vex/core/tools/secrets"
import type { SecretRequest } from "@vex/core/vault/schema"
import { cardById } from "@vex/server/chat/card-queries"
import { appendEvent } from "@vex/server/chat/event-store"
import { openTurnOf } from "@vex/server/chat/thread-store"
import { type CardRow, SecretRow } from "@vex/server/database/bot-agent"
import type { Sealed } from "@vex/server/vault/sealing"

export function saveSealedSecret(
  storage: DurableObjectStorage,
  request: SecretRequest,
  sealed: Sealed,
  now: number,
): SecretRow {
  return SecretRow.parse(
    storage.sql
      .exec(
        `INSERT INTO secrets (name, origin, placement, purpose, ciphertext, iv, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (name) DO UPDATE SET origin = excluded.origin, placement = excluded.placement,
            purpose = excluded.purpose, ciphertext = excluded.ciphertext, iv = excluded.iv,
            updated_at = excluded.updated_at
          RETURNING *`,
        request.name,
        request.origin,
        JSON.stringify(request.placement),
        request.purpose,
        sealed.ciphertext,
        sealed.iv,
        now,
        now,
      )
      .one(),
  )
}

/** Checks the original approval, not another card or a turn that continued after the seal. */
export function checkSecretCard(
  storage: DurableObjectStorage,
  expected: CardRow,
  active: () => boolean,
): void {
  const card = cardById(storage, expected.id)

  if (
    card?.state !== "open" ||
    card.action !== REQUEST_SECRET.name ||
    card.thread_id !== expected.thread_id ||
    card.turn_id !== expected.turn_id ||
    card.opened_seq !== expected.opened_seq ||
    !active() ||
    openTurnOf(storage, expected.thread_id)?.id !== expected.turn_id
  ) {
    throw socketError("conflict", "This request is closed. Ask the bot to request it again.")
  }
}

/** Sealing is already complete; save the bytes and close the exact card in one transaction. */
export function commitSecretCard(
  storage: DurableObjectStorage,
  card: CardRow,
  request: SecretRequest,
  sealed: Sealed,
  active: () => boolean,
) {
  return storage.transactionSync(() => {
    checkSecretCard(storage, card, active)

    const now = Date.now()
    const row = saveSealedSecret(storage, request, sealed, now)
    const record = appendEvent(storage, {
      threadId: card.thread_id,
      turnId: card.turn_id,
      event: { type: "answer", cardId: card.id, decision: "allow" },
      at: now,
    })

    return { row, record }
  })
}
