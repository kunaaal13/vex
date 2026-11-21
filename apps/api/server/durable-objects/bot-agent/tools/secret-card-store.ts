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

/** Settings replacements never recreate a deleted row or overwrite a newer sealed value. */
export function replaceSealedSecret(
  storage: DurableObjectStorage,
  expected: SecretRow,
  sealed: Sealed,
  now: number,
): SecretRow {
  const [row] = storage.sql
    .exec(
      `UPDATE secrets SET ciphertext = ?, iv = ?, updated_at = ?
        WHERE name = ? AND ciphertext = ? AND iv = ? RETURNING *`,
      sealed.ciphertext,
      sealed.iv,
      now,
      expected.name,
      expected.ciphertext,
      expected.iv,
    )
    .toArray()

  if (!row)
    throw socketError(
      "conflict",
      "This secret changed or was removed. Refresh Settings and try again.",
    )

  return SecretRow.parse(row)
}

/** Checks the captured encrypted version without opening the value again. */
export function secretStillMatches(
  storage: DurableObjectStorage,
  name: string,
  sealed: Sealed,
): boolean {
  const rows = storage.sql.exec(
    "SELECT 1 FROM secrets WHERE name = ? AND ciphertext = ? AND iv = ?",
    name,
    sealed.ciphertext,
    sealed.iv,
  )

  return rows.toArray().length === 1
}

/** A pending card save may replace only the sealed slot it saw before preparing the value. */
export function checkSecretSlot(
  storage: DurableObjectStorage,
  name: string,
  expected: Sealed | null,
): void {
  const current = expected
    ? secretStillMatches(storage, name, expected)
    : storage.sql.exec("SELECT 1 FROM secrets WHERE name = ?", name).toArray().length === 0

  if (!current) {
    throw socketError("conflict", "This secret changed while you were saving it. Try again.")
  }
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
  expected: Sealed | null,
  sealed: Sealed,
  active: () => boolean,
) {
  return storage.transactionSync(() => {
    checkSecretCard(storage, card, active)
    checkSecretSlot(storage, request.name, expected)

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
