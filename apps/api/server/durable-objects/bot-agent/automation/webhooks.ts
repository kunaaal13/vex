import { parseBotAgentName } from "@vex/core/auth/access"
import { BOT_PAUSED_NOTE } from "@vex/core/bots/schema"
import { socketError } from "@vex/core/protocol/socket-error"
import { itemEvent } from "@vex/core/triggers/item-events"
import {
  type CreatedWebhook,
  CreateWebhookInput,
  UpdateWebhookInput,
  type Webhook,
  type WebhookDeliveryOutcome,
  WebhookIdInput,
  WebhookSigningInput,
} from "@vex/core/triggers/schema"
import { filteredOut, pointerValue } from "@vex/core/triggers/webhook-filters"
import {
  deliveryEvent,
  type SignatureScheme,
  WEBHOOK_PRESETS,
} from "@vex/core/triggers/webhook-presets"
import {
  dedupeSince,
  DeliveryHeaders,
  deliveryKey,
  parsePayload,
  webhookPath,
  webhookPrompt,
} from "@vex/core/triggers/webhooks"
import { isNumber } from "@vex/core/utils/guards"
import { sha256Text } from "@vex/core/utils/hash"
import type { JsonValue } from "@vex/core/utils/json"
import { createThread, renameThread } from "@vex/server/chat/thread-store"
import {
  type SignatureCheck,
  SIGNING_SECRET_PREFIX,
  verifyDelivery,
} from "@vex/server/triggers/webhook-signature"
import {
  deleteWebhook,
  insertWebhook,
  markWebhookDelivery,
  receiptSeen,
  recordDelivery,
  recordReceipt,
  setWebhookSecret,
  setWebhookSigningSecret,
  toWebhook,
  updateWebhook,
  webhookAuthCurrent,
  webhookDeliveries,
  webhookFilters,
  webhookRow,
  webhookRows,
} from "@vex/server/triggers/webhook-store"

import { routeItemEvent } from "../conversation/chat-links"
import { publishThreads } from "../conversation/events"
import { randomFence, randomSecret, secretMatches } from "../crypto"
import type { BotHost } from "../host"
import { botPaused } from "../paused"
import { queueDelivery, webhookChatBusy } from "./webhook-backlog"

/**
 * Webhooks: each has its own chat; a verified delivery becomes a background turn there, or wakes
 * the chats that follow the pull request or issue it is about.
 */

export function listWebhooks(host: BotHost): Webhook[] {
  return webhookRows(host.storage).map((row) =>
    toWebhook(row, webhookDeliveries(host.storage, row.id)),
  )
}

/** A signing secret Vex makes. */
const newSigningSecret = () => `${SIGNING_SECRET_PREFIX}${randomSecret()}`

/**
 * Creates a webhook with its own chat. The URL path, and the signing secret when `signed`, are
 * returned this once; only the URL secret's hash is kept. A sender that makes its own signing
 * secret (Linear, Stripe) gets none here: the user pastes the sender's in next.
 */
export async function createWebhook(
  host: BotHost,
  input: CreateWebhookInput,
): Promise<CreatedWebhook> {
  const { name, instruction, signed, preset, filters } = CreateWebhookInput.parse(input)
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const now = Date.now()
  const threadId = createThread(host.storage, now)
  const secret = randomSecret()
  const makesSecret = signed === true && !WEBHOOK_PRESETS[preset].senderSecret
  const signingSecret = makesSecret ? newSigningSecret() : null

  renameThread(host.storage, threadId, `Webhook · ${name}`)

  const id = insertWebhook(
    host.storage,
    {
      name,
      instruction,
      secretHash: await sha256Text(secret),
      signingSecret,
      threadId,
      preset,
      filters,
    },
    now,
  )

  publishThreads(host)

  return {
    webhook: webhook(host, id),
    path: webhookPath(owner.userId, owner.botId, id, secret),
    signingSecret,
  }
}

/** Changes a webhook's name, instruction or filters. */
export function editWebhook(host: BotHost, input: UpdateWebhookInput): Webhook {
  const { id, ...change } = UpdateWebhookInput.parse(input)

  if (!webhookRow(host.storage, id)) throw socketError("not_found", "No such webhook")

  updateWebhook(host.storage, id, change)

  return webhook(host, id)
}

/** A new secret: the old URL stops working. Returns the new path, shown once. */
export async function rotateWebhook(host: BotHost, input: WebhookIdInput): Promise<CreatedWebhook> {
  const { id } = WebhookIdInput.parse(input)
  const row = webhookRow(host.storage, id)
  const owner = parseBotAgentName(host.name)

  if (!row || !owner) throw socketError("not_found", "No such webhook")

  const secret = randomSecret()

  setWebhookSecret(host.storage, id, await sha256Text(secret))

  return {
    webhook: webhook(host, id),
    path: webhookPath(owner.userId, owner.botId, id, secret),
    signingSecret: null,
  }
}

/**
 * Requires signed deliveries, or stops requiring them. With `secret` (the sender's own, from
 * Linear or Stripe) that is the secret, and it is not sent back; without it a new one is made and
 * returned this once (any earlier one stops working).
 */
export function setWebhookSigning(host: BotHost, input: WebhookSigningInput): CreatedWebhook {
  const { id, signed, secret } = WebhookSigningInput.parse(input)
  const row = webhookRow(host.storage, id)

  if (!row) throw socketError("not_found", "No such webhook")

  if (signed && !secret && WEBHOOK_PRESETS[row.preset].senderSecret) {
    throw socketError(
      "invalid_input",
      `Paste the signing secret ${WEBHOOK_PRESETS[row.preset].label} shows for this webhook`,
    )
  }

  const made = signed && !secret ? newSigningSecret() : null

  setWebhookSigningSecret(host.storage, id, signed ? (secret ?? made) : null)

  return { webhook: webhook(host, id), path: null, signingSecret: made }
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

/** The header a scheme's signature arrives in, for the log when it is missing. */
const SIGNATURE_HEADER_NAMES = {
  hmac: "X-Hub-Signature-256 or X-Vex-Signature",
  linear: "Linear-Signature",
  stripe: "Stripe-Signature",
} satisfies Record<SignatureScheme, string>

/** When the body says it was sent (Linear's `webhookTimestamp`, ms), or null. */
function bodyTimestamp(payload: JsonValue): number | null {
  const value = pointerValue(payload, "/webhookTimestamp")

  return isNumber(value) ? value : null
}

/**
 * How the delivery's signature checks out. Without a signing secret any delivery passes, unless
 * the sender makes its own secret and the user has not pasted it yet (`no_secret`).
 */
async function signatureCheck(
  signingSecret: string | null,
  preset: { scheme: SignatureScheme; senderSecret: boolean },
  delivery: { body: ArrayBuffer; headers: DeliveryHeaders; payload: JsonValue },
): Promise<SignatureCheck | "no_secret"> {
  if (signingSecret === null) return preset.senderSecret ? "no_secret" : "valid"

  return verifyDelivery({
    scheme: preset.scheme,
    secret: signingSecret,
    body: delivery.body,
    headers: delivery.headers,
    now: Date.now(),
    bodyTimestamp: bodyTimestamp(delivery.payload),
  })
}

/**
 * One delivery from `/hooks/...` (DO RPC from the Worker entry, which checked size and method).
 * Answers with an HTTP status: 202 accepted (or handed to the chats that follow its item), 200 a
 * repeat of a delivery taken lately, one the filters left out or one with nothing to act on, 401 no
 * or a wrong signature on a webhook that requires one, or a signed timestamp outside the replay
 * window, 404 unknown, wrong URL secret or changed authorization, 409 while a linked chat's
 * routing failed. A delivery waits for its busy chat (`runWebhookDelivery`). Changed authorization
 * leaves no new local receipt; delivery logs never include the raw body or a secret.
 */
export async function webhookDelivery(
  host: BotHost,
  hookId: number,
  secret: string,
  delivery: { body: ArrayBuffer; headers: DeliveryHeaders },
): Promise<WebhookStatus> {
  const headers = DeliveryHeaders.parse(delivery.headers)
  const row = webhookRow(host.storage, hookId)

  if (!row || !(await secretMatches(secret, row.secret_hash))) return 404

  const preset = WEBHOOK_PRESETS[row.preset]
  const body = new TextDecoder().decode(delivery.body)
  const key = deliveryKey(headers.deliveryId, await sha256Text(body))
  const payload = parsePayload(body, headers.contentType)

  const check = await signatureCheck(row.signing_secret, preset, {
    body: delivery.body,
    headers,
    payload,
  })
  const paused = await botPaused(host)

  if (!webhookAuthCurrent(host.storage, row)) return 404

  // Settings cannot interleave with local writes before the next await.
  const now = Date.now()

  const log = (outcome: WebhookDeliveryOutcome, reason: string | null) =>
    recordDelivery(host.storage, { webhookId: row.id, at: now, key, outcome, reason })

  if (check === "no_secret") {
    log("unsigned", `Paste ${preset.label}'s signing secret on the webhooks card first`)

    return 401
  }

  if (check === "missing") {
    log("unsigned", `No ${SIGNATURE_HEADER_NAMES[preset.scheme]} header`)

    return 401
  }

  if (check === "invalid") {
    log("bad_signature", "Signature does not match the body")

    return 401
  }

  if (check === "stale") {
    log("stale", "Signed more than 5 minutes away from now: a replay, or the sender's clock is off")

    return 401
  }

  if (receiptSeen(host.storage, row.id, key, dedupeSince(key, now))) {
    log("duplicate", "Already ran this delivery")

    return 200
  }

  // The user paused the whole bot: logged and acknowledged, so the sender does not retry it.
  if (paused) {
    log("paused", BOT_PAUSED_NOTE)

    return 200
  }

  const event = deliveryEvent(row.preset, headers, payload)

  // GitHub pings a new webhook once: proof it works, nothing for the bot to do.
  if (row.preset === "github" && event?.type === "ping") {
    log("ignored", "GitHub's ping: the webhook is set up")

    return 200
  }

  const filtered = filteredOut(webhookFilters(row), event, payload)

  if (filtered) {
    log("ignored", filtered)

    return 200
  }

  const item = itemEvent(row.preset, event, payload)
  let routedKey: string | null = null

  if (item) {
    const scopedKey = `${key.startsWith("id:") ? "id:" : "body:"}${await sha256Text(JSON.stringify([host.name, row.id, key]))}`

    if (!webhookAuthCurrent(host.storage, row)) return 404

    routedKey = scopedKey
    const flightKey = `${row.id}:${key}`

    if (receiptSeen(host.storage, row.id, key, dedupeSince(key, Date.now()))) return 200

    if (host.state.routingDeliveries.has(flightKey)) return 409

    host.state.routingDeliveries.add(flightKey)

    try {
      const routing = await routeItemEvent(host, item, scopedKey)

      // Routing has already begun; changed settings only block subsequent local effects.
      if (!webhookAuthCurrent(host.storage, row)) return 404

      if (routing.matched > 0) {
        recordReceipt(host.storage, row.id, key, now)
        host.storage.sql.exec("DELETE FROM link_delivery_targets WHERE delivery_key = ?", scopedKey)
        log("linked", routing.reason)
        markWebhookDelivery(host.storage, row.id, now)

        return 202
      }

      if (!item.wake) {
        recordReceipt(host.storage, row.id, key, now)
        host.storage.sql.exec("DELETE FROM link_delivery_targets WHERE delivery_key = ?", scopedKey)
        log("ignored", `${item.ref}: ${item.quiet ?? "nothing to act on"}`.slice(0, 200))

        return 200
      }
    } catch {
      if (!webhookAuthCurrent(host.storage, row)) return 404

      log("busy", "Linked chat delivery failed; the sender may retry")

      return 409
    } finally {
      host.state.routingDeliveries.delete(flightKey)
    }
  }

  recordReceipt(host.storage, row.id, key, now)

  if (routedKey)
    host.storage.sql.exec("DELETE FROM link_delivery_targets WHERE delivery_key = ?", routedKey)

  // A chat still answering takes this delivery once it is free, in order, instead of refusing it.
  const waiting = webhookChatBusy(host, row.thread_id)
  const deliveryRowId = log("accepted", waiting ? "Waits for the chat's current reply" : null)

  markWebhookDelivery(host.storage, row.id, now)
  await queueDelivery(host, {
    clientId: `hook:${row.id}:${deliveryRowId}`,
    webhookId: row.id,
    threadId: row.thread_id,
    text: webhookPrompt(row, { body, contentType: headers.contentType }, randomFence()),
    label: row.name,
    at: now,
  })

  return 202
}
