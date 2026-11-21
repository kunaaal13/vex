import { deliveryHeaders, parseWebhookPath, WEBHOOK_BODY_MAX } from "@vex/core/triggers/webhooks"

import type { WebhookStatus } from "../durable-objects/bot-agent/automation/webhooks"
import { readBody } from "./read-body"

/** One delivery as the bot checks it: the raw body and the headers a signature may need. */
export interface WebhookDelivery {
  body: ArrayBuffer
  headers: ReturnType<typeof deliveryHeaders>
}

/** The roster reads and the bot a delivery reaches, so the existence checks are testable. */
export interface WebhookDeps {
  /** Whether the account exists and is not turned off: read from D1, never from a Durable Object. */
  accountLive(userId: string): Promise<boolean>
  /** Whether the user's hub has this bot; an unknown id never wakes an empty BotAgent. */
  hasBot(userId: string, botId: number): Promise<boolean>
  deliver(
    userId: string,
    botId: number,
    hookId: number,
    secret: string,
    delivery: WebhookDelivery,
  ): Promise<WebhookStatus>
}

const STATUS_TEXT = {
  200: "Received; nothing to run",
  202: "Accepted",
  401: "Missing, invalid or expired signature",
  404: "Not found",
  409: "Busy with the last delivery; retry shortly",
} satisfies Record<WebhookStatus, string>

/**
 * `/hooks/...`: a webhook delivery. The URL is the credential, plus a signature of the raw
 * body when the webhook requires one; the BotAgent checks both. The account and the bot must exist
 * before any Durable Object named in the URL is woken.
 */
export async function webhook(request: Request, url: URL, deps: WebhookDeps): Promise<Response> {
  const target = parseWebhookPath(url.pathname)

  if (!target) return new Response("Not found", { status: 404 })

  const live = await deps.accountLive(target.userId)

  if (!live) return new Response("Not found", { status: 404 })

  const known = await deps.hasBot(target.userId, target.botId)

  if (!known) return new Response("Not found", { status: 404 })

  if (request.method !== "POST") return new Response("Use POST", { status: 405 })

  const declared = Number(request.headers.get("Content-Length") ?? "0")

  if (declared > WEBHOOK_BODY_MAX) return new Response("Body too large", { status: 413 })

  const body = await readBody(request.body, WEBHOOK_BODY_MAX)

  if (!body) return new Response("Body too large", { status: 413 })

  const status = await deps.deliver(target.userId, target.botId, target.hookId, target.secret, {
    body,
    headers: deliveryHeaders(request.headers),
  })

  return new Response(STATUS_TEXT[status], { status })
}
