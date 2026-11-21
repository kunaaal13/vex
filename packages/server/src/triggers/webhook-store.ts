import {
  type Webhook,
  type WebhookDeliveryOutcome,
  WebhookFilters,
  type WebhookPreset,
} from "@vex/core/triggers/schema"
import { hasFilters, NO_FILTERS } from "@vex/core/triggers/webhook-filters"
import { DEDUPE_WINDOW_MS, DELIVERY_LOG_SIZE } from "@vex/core/triggers/webhooks"
import { isUndefined } from "@vex/core/utils/guards"
import { WebhookDeliveryRow, WebhookRow } from "@vex/server/database/bot-agent"

/** A BotAgent's webhooks, their delivery logs and their dedupe receipts in its SQLite. */

/** A webhook's filters; stored ones that no longer parse let everything through. */
export function webhookFilters(row: WebhookRow): WebhookFilters {
  if (row.filters === null) return NO_FILTERS

  try {
    const parsed = WebhookFilters.safeParse(JSON.parse(row.filters))

    return parsed.success ? parsed.data : NO_FILTERS
  } catch {
    return NO_FILTERS
  }
}

/** Filters as stored: null when there are none. */
function storedFilters(filters: WebhookFilters | undefined): string | null {
  return filters && hasFilters(filters) ? JSON.stringify(filters) : null
}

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
    preset: row.preset,
    filters: webhookFilters(row),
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

/** Whether the stored URL and signature settings still match the delivery's authorization. */
export function webhookAuthCurrent(
  storage: DurableObjectStorage,
  row: Pick<WebhookRow, "id" | "secret_hash" | "signing_secret" | "preset">,
): boolean {
  const current = storage.sql
    .exec(
      `SELECT 1 FROM webhooks
       WHERE id = ? AND secret_hash = ? AND signing_secret IS ? AND preset = ?`,
      row.id,
      row.secret_hash,
      row.signing_secret,
      row.preset,
    )
    .toArray()

  return current.length > 0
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
    preset: WebhookPreset
    filters: WebhookFilters | undefined
  },
  now: number,
): number {
  const [row] = storage.sql
    .exec(
      `INSERT INTO webhooks
          (name, instruction, secret_hash, signing_secret, thread_id, created_at, preset, filters)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      hook.name,
      hook.instruction,
      hook.secretHash,
      hook.signingSecret,
      hook.threadId,
      now,
      hook.preset,
      storedFilters(hook.filters),
    )
    .toArray()

  return WebhookRow.pick({ id: true }).parse(row).id
}

/** Changes a webhook's name, instruction or filters; what is undefined stays. */
export function updateWebhook(
  storage: DurableObjectStorage,
  id: number,
  change: {
    name?: string | undefined
    instruction?: string | undefined
    filters?: WebhookFilters | undefined
  },
): void {
  if (!isUndefined(change.name)) {
    storage.sql.exec("UPDATE webhooks SET name = ? WHERE id = ?", change.name, id)
  }

  if (!isUndefined(change.instruction)) {
    storage.sql.exec("UPDATE webhooks SET instruction = ? WHERE id = ?", change.instruction, id)
  }

  if (!isUndefined(change.filters)) {
    storage.sql.exec(
      "UPDATE webhooks SET filters = ? WHERE id = ?",
      storedFilters(change.filters),
      id,
    )
  }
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

/** Deletes a webhook, its delivery log and its receipts. */
export function deleteWebhook(storage: DurableObjectStorage, id: number) {
  storage.sql.exec("DELETE FROM webhook_deliveries WHERE webhook_id = ?", id)
  storage.sql.exec("DELETE FROM webhook_receipts WHERE webhook_id = ?", id)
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

/** Whether the webhook took a delivery with this key after `since` (see `dedupeSince`). */
export function receiptSeen(
  storage: DurableObjectStorage,
  webhookId: number,
  key: string,
  since: number,
): boolean {
  const [row] = storage.sql
    .exec(
      "SELECT 1 FROM webhook_receipts WHERE webhook_id = ? AND delivery_key = ? AND at > ? LIMIT 1",
      webhookId,
      key,
      since,
    )
    .toArray()

  return !isUndefined(row)
}

/** Remembers that the webhook took a delivery, and forgets receipts past the dedupe window. */
export function recordReceipt(
  storage: DurableObjectStorage,
  webhookId: number,
  key: string,
  at: number,
): void {
  storage.sql.exec(
    "INSERT OR REPLACE INTO webhook_receipts (webhook_id, delivery_key, at) VALUES (?, ?, ?)",
    webhookId,
    key,
    at,
  )
  storage.sql.exec(
    "DELETE FROM webhook_receipts WHERE webhook_id = ? AND at <= ?",
    webhookId,
    at - DEDUPE_WINDOW_MS,
  )
}

/** Forgets a receipt, so the sender's retry of a delivery that was not run is taken. */
export function forgetReceipt(storage: DurableObjectStorage, webhookId: number, key: string) {
  storage.sql.exec(
    "DELETE FROM webhook_receipts WHERE webhook_id = ? AND delivery_key = ?",
    webhookId,
    key,
  )
}

/** Logs one delivery and returns its row id; the newest `DELIVERY_LOG_SIZE` are kept. */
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
      AND id NOT IN (SELECT id FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT ?)`,
    delivery.webhookId,
    delivery.webhookId,
    DELIVERY_LOG_SIZE,
  )

  return id
}
