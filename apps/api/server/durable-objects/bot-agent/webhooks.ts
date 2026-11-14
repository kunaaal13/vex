import { parseBotAgentName } from "@kriyabot/auth/access"
import { createThread, openTurnOf, renameThread } from "@kriyabot/chat/event-store"
import { BOT_PAUSED_NOTE } from "@kriyabot/protocol/hub-socket"
import {
  type CreatedWebhook,
  CreateWebhookInput,
  type Webhook,
  type WebhookDeliveryOutcome,
  WebhookIdInput,
  WebhookSigningInput,
} from "@kriyabot/protocol/triggers"
import { checkSignature, SIGNING_SECRET_PREFIX } from "@kriyabot/triggers/webhook-signature"
import {
  deleteWebhook,
  deliverySeen,
  insertWebhook,
  markWebhookDelivery,
  recordDelivery,
  setWebhookSecret,
  setWebhookSigningSecret,
  toWebhook,
  webhookDeliveries,
  webhookRow,
  webhookRows,
} from "@kriyabot/triggers/webhook-store"
import { dedupeSince, deliveryKey, webhookPath, webhookPrompt } from "@kriyabot/triggers/webhooks"

import { publishThreads } from "./events"
import { randomFence, randomSecret, secretMatches, sha256, socketError } from "./helpers"
import type { BotHost } from "./host"
import { botPaused } from "./paused"

/** Webhooks: each has its own chat; a verified delivery becomes a background turn. */

export function listWebhooks(host: BotHost): Webhook[] {
  return webhookRows(host.storage).map((row) =>
    toWebhook(row, webhookDeliveries(host.storage, row.id)),
  )
}

/**
 * Creates a webhook with its own chat. The URL path, and the signing secret when `signed`, are
 * returned this once; only the URL secret's hash is kept.
 */
export async function createWebhook(
  host: BotHost,
  input: CreateWebhookInput,
): Promise<CreatedWebhook> {
  const { name, instruction, signed } = CreateWebhookInput.parse(input)
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const now = Date.now()
  const threadId = createThread(host.storage, now)
  const secret = randomSecret()
  const signingSecret = signed ? `${SIGNING_SECRET_PREFIX}${randomSecret()}` : null

  renameThread(host.storage, threadId, `Webhook · ${name}`)

  const id = insertWebhook(
    host.storage,
    { name, instruction, secretHash: await sha256(secret), signingSecret, threadId },
    now,
  )

  publishThreads(host)

  return {
    webhook: webhook(host, id),
    path: webhookPath(owner.userId, owner.botId, id, secret),
    signingSecret,
  }
}

/** A new secret: the old URL stops working. Returns the new path, shown once. */
export async function rotateWebhook(host: BotHost, input: WebhookIdInput): Promise<CreatedWebhook> {
  const { id } = WebhookIdInput.parse(input)
  const row = webhookRow(host.storage, id)
  const owner = parseBotAgentName(host.name)

  if (!row || !owner) throw socketError("not_found", "No such webhook")

  const secret = randomSecret()

  setWebhookSecret(host.storage, id, await sha256(secret))

  return {
    webhook: webhook(host, id),
    path: webhookPath(owner.userId, owner.botId, id, secret),
    signingSecret: null,
  }
}

/**
 * Requires signed deliveries with a new signing secret (returned this once; any earlier one stops
 * working), or stops requiring them.
 */
export function setWebhookSigning(host: BotHost, input: WebhookSigningInput): CreatedWebhook {
  const { id, signed } = WebhookSigningInput.parse(input)

  if (!webhookRow(host.storage, id)) throw socketError("not_found", "No such webhook")

  const signingSecret = signed ? `${SIGNING_SECRET_PREFIX}${randomSecret()}` : null

  setWebhookSigningSecret(host.storage, id, signingSecret)

  return { webhook: webhook(host, id), path: null, signingSecret }
}

/** Deletes a webhook and its deliveries log; its chat stays, with past deliveries. */
export function removeWebhook(host: BotHost, input: WebhookIdInput): void {
  const { id } = WebhookIdInput.parse(input)

  deleteWebhook(host.storage, id)
}

export function webhook(host: BotHost, id: number): Webhook {
  const row = webhookRow(host.storage, id)

  if (!row) throw socketError("not_found", "No such webhook")

  return toWebhook(row, webhookDeliveries(host.storage, id))
}

/** How a webhook delivery went, as the HTTP status its sender gets. */
export type WebhookStatus = 200 | 202 | 401 | 404 | 409

/**
 * One delivery from `/hooks/...` (DO RPC from the Worker entry, which checked size and method).
 * Answers with an HTTP status: 202 accepted, 200 a repeat of a delivery accepted lately (ignored),
 * 401 no or a wrong signature on a webhook that requires one, 404 unknown or wrong URL secret,
 * 409 while the webhook's chat is still answering the last delivery. Every answer but 404 is logged.
 */
export async function webhookDelivery(
  host: BotHost,
  hookId: number,
  secret: string,
  delivery: {
    body: ArrayBuffer
    contentType: string | null
    deliveryId: string | null
    signature: string | null
  },
): Promise<WebhookStatus> {
  const row = webhookRow(host.storage, hookId)

  if (!row || !(await secretMatches(secret, row.secret_hash))) return 404

  const body = new TextDecoder().decode(delivery.body)
  const key = deliveryKey(delivery.deliveryId, await sha256(body))

  const check = row.signing_secret
    ? await checkSignature(row.signing_secret, delivery.body, delivery.signature)
    : "valid"

  const paused = await botPaused(host)

  // Everything after the awaits runs in one go, so two copies of a delivery cannot both pass.
  const now = Date.now()

  const log = (outcome: WebhookDeliveryOutcome, reason: string | null) =>
    recordDelivery(host.storage, { webhookId: row.id, at: now, key, outcome, reason })

  if (check === "missing") {
    log("unsigned", "No X-Hub-Signature-256 or X-Kriya-Signature header")

    return 401
  }

  if (check === "invalid") {
    log("bad_signature", "Signature does not match the body")

    return 401
  }

  if (deliverySeen(host.storage, row.id, key, dedupeSince(key, now))) {
    log("duplicate", "Already ran this delivery")

    return 200
  }

  // The user paused the whole bot: logged and acknowledged, so the sender does not retry it.
  if (paused) {
    log("paused", BOT_PAUSED_NOTE)

    return 200
  }

  if (openTurnOf(host.storage, row.thread_id)) {
    log("busy", "The chat was still answering; the sender may retry")

    return 409
  }

  const deliveryRowId = log("accepted", null)

  markWebhookDelivery(host.storage, row.id, now)
  host.waitUntil(
    host.backgroundTurn({
      threadId: row.thread_id,
      text: webhookPrompt(row, { body, contentType: delivery.contentType }, randomFence()),
      clientId: `hook:${row.id}:${deliveryRowId}`,
      label: row.name,
    }),
  )

  return 202
}
