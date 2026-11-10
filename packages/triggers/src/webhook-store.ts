import { WebhookDeliveryRow, WebhookRow } from "@kriyabot/database/bot-agent"
import type { Webhook, WebhookDeliveryOutcome } from "@kriyabot/protocol/triggers"

import { DEDUPE_WINDOW_MS, DELIVERY_LOG_SIZE } from "./webhooks"

/** A BotAgent's webhooks and their delivery logs in its SQLite. */

/** Rows a webhook keeps at most, whatever their age: a flood of repeats cannot grow the table. */
const DELIVERY_ROWS_MAX = 1000

/** The browser's view of a webhook: never its secrets, only whether it requires signatures. */
export function toWebhook(row: WebhookRow, deliveries: readonly WebhookDeliveryRow[]): Webhook {
  return {
    id: row.id,
    name: row.name,
    instruction: row.instruction,
    threadId: row.thread_id,
    createdAt: row.created_at,
    lastAt: row.last_at,
    signed: row.signing_secret !== null,
    deliveries: deliveries.map((delivery) => ({
      id: delivery.id,
      at: delivery.at,
      outcome: delivery.outcome,
      reason: delivery.reason,
    })),
  }
}

/** Every webhook, oldest first. */
export function webhookRows(storage: DurableObjectStorage): WebhookRow[] {
  return storage.sql
    .exec("SELECT * FROM webhooks ORDER BY created_at")
    .toArray()
    .map((row) => WebhookRow.parse(row))
}

/** One webhook, or null. */
export function webhookRow(storage: DurableObjectStorage, id: number): WebhookRow | null {
  const [row] = storage.sql.exec("SELECT * FROM webhooks WHERE id = ?", id).toArray()

  return row ? WebhookRow.parse(row) : null
}

/** Adds a webhook; `signingSecret` null means deliveries need no signature. Returns its id. */
export function insertWebhook(
  storage: DurableObjectStorage,
  hook: {
    name: string
    instruction: string
    secretHash: string
    signingSecret: string | null
    threadId: number
  },
  now: number,
): number {
  const [row] = storage.sql
    .exec(
      `INSERT INTO webhooks (name, instruction, secret_hash, signing_secret, thread_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      hook.name,
      hook.instruction,
      hook.secretHash,
      hook.signingSecret,
      hook.threadId,
      now,
    )
    .toArray()

  return WebhookRow.pick({ id: true }).parse(row).id
}

/** A new URL secret (its hash). */
export function setWebhookSecret(storage: DurableObjectStorage, id: number, secretHash: string) {
  storage.sql.exec("UPDATE webhooks SET secret_hash = ? WHERE id = ?", secretHash, id)
}

/** A new signing secret, or null to stop requiring signatures. */
export function setWebhookSigningSecret(
  storage: DurableObjectStorage,
  id: number,
  signingSecret: string | null,
) {
  storage.sql.exec("UPDATE webhooks SET signing_secret = ? WHERE id = ?", signingSecret, id)
}

/** When the webhook last ran a delivery. */
export function markWebhookDelivery(storage: DurableObjectStorage, id: number, at: number) {
  storage.sql.exec("UPDATE webhooks SET last_at = ? WHERE id = ?", at, id)
}

/** Deletes a webhook and its delivery log. */
export function deleteWebhook(storage: DurableObjectStorage, id: number) {
  storage.sql.exec("DELETE FROM webhook_deliveries WHERE webhook_id = ?", id)
  storage.sql.exec("DELETE FROM webhooks WHERE id = ?", id)
}

/** A webhook's newest deliveries first, as many as its log shows. */
export function webhookDeliveries(
  storage: DurableObjectStorage,
  webhookId: number,
): WebhookDeliveryRow[] {
  return storage.sql
    .exec(
      "SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT ?",
      webhookId,
      DELIVERY_LOG_SIZE,
    )
    .toArray()
    .map((row) => WebhookDeliveryRow.parse(row))
}

/** Whether a delivery with this key was accepted after `since` (see `dedupeSince`). */
export function deliverySeen(
  storage: DurableObjectStorage,
  webhookId: number,
  key: string,
  since: number,
): boolean {
  const [row] = storage.sql
    .exec(
      `SELECT 1 FROM webhook_deliveries
        WHERE webhook_id = ? AND delivery_key = ? AND outcome = 'accepted' AND at > ? LIMIT 1`,
      webhookId,
      key,
      since,
    )
    .toArray()

  return row !== undefined
}

/**
 * Logs one delivery and returns its row id. Keeps the newest `DELIVERY_LOG_SIZE`, plus accepted
 * ones still inside the dedupe window (they are what repeats are matched against).
 */
export function recordDelivery(
  storage: DurableObjectStorage,
  delivery: {
    webhookId: number
    at: number
    key: string
    outcome: WebhookDeliveryOutcome
    reason: string | null
  },
): number {
  const [row] = storage.sql
    .exec(
      `INSERT INTO webhook_deliveries (webhook_id, at, delivery_key, outcome, reason)
        VALUES (?, ?, ?, ?, ?) RETURNING id`,
      delivery.webhookId,
      delivery.at,
      delivery.key,
      delivery.outcome,
      delivery.reason,
    )
    .toArray()

  const { id } = WebhookDeliveryRow.pick({ id: true }).parse(row)

  storage.sql.exec(
    `DELETE FROM webhook_deliveries WHERE webhook_id = ?
      AND (outcome != 'accepted' OR at <= ?)
      AND id NOT IN (SELECT id FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT ?)`,
    delivery.webhookId,
    delivery.at - DEDUPE_WINDOW_MS,
    delivery.webhookId,
    DELIVERY_LOG_SIZE,
  )
  storage.sql.exec(
    `DELETE FROM webhook_deliveries WHERE webhook_id = ?
      AND id NOT IN (SELECT id FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT ?)`,
    delivery.webhookId,
    delivery.webhookId,
    DELIVERY_ROWS_MAX,
  )

  return id
}
