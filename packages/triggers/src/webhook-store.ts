import { WebhookRow } from "@kriyabot/database/bot-agent"
import type { Webhook } from "@kriyabot/protocol/triggers"

/** A BotAgent's webhooks in its SQLite. */

export function toWebhook(row: WebhookRow): Webhook {
  return {
    id: row.id,
    name: row.name,
    instruction: row.instruction,
    threadId: row.thread_id,
    createdAt: row.created_at,
    lastAt: row.last_at,
  }
}

export function webhookRows(storage: DurableObjectStorage): WebhookRow[] {
  return storage.sql
    .exec("SELECT * FROM webhooks ORDER BY created_at")
    .toArray()
    .map((row) => WebhookRow.parse(row))
}

export function webhookRow(storage: DurableObjectStorage, id: number): WebhookRow | null {
  const [row] = storage.sql.exec("SELECT * FROM webhooks WHERE id = ?", id).toArray()

  return row ? WebhookRow.parse(row) : null
}

export function insertWebhook(
  storage: DurableObjectStorage,
  hook: { name: string; instruction: string; secretHash: string; threadId: number },
  now: number,
): number {
  const [row] = storage.sql
    .exec(
      `INSERT INTO webhooks (name, instruction, secret_hash, thread_id, created_at)
        VALUES (?, ?, ?, ?, ?) RETURNING id`,
      hook.name,
      hook.instruction,
      hook.secretHash,
      hook.threadId,
      now,
    )
    .toArray()

  return WebhookRow.pick({ id: true }).parse(row).id
}

export function setWebhookSecret(storage: DurableObjectStorage, id: number, secretHash: string) {
  storage.sql.exec("UPDATE webhooks SET secret_hash = ? WHERE id = ?", secretHash, id)
}

export function markWebhookDelivery(storage: DurableObjectStorage, id: number, at: number) {
  storage.sql.exec("UPDATE webhooks SET last_at = ? WHERE id = ?", at, id)
}

export function deleteWebhook(storage: DurableObjectStorage, id: number) {
  storage.sql.exec("DELETE FROM webhooks WHERE id = ?", id)
}
