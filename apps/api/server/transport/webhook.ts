import { botAgentName } from "@vex/core/auth/access"
import { deliveryHeaders, parseWebhookPath, WEBHOOK_BODY_MAX } from "@vex/core/triggers/webhooks"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { getAgentByName } from "agents"

import type { WebhookStatus } from "../durable-objects/bot-agent/automation/webhooks"
import { readBody } from "./read-body"

/**
 * `/hooks/...`: a webhook delivery. The URL is the credential, plus a signature of the raw
 * body when the webhook requires one; the BotAgent checks both.
 */
export async function webhook(request: Request, env: Env, url: URL): Promise<Response> {
  const target = parseWebhookPath(url.pathname)

  if (!target) return new Response("Not found", { status: 404 })

  if (await isDisabled(env.DB, target.userId)) return new Response("Not found", { status: 404 })

  if (request.method !== "POST") return new Response("Use POST", { status: 405 })

  const declared = Number(request.headers.get("Content-Length") ?? "0")

  if (declared > WEBHOOK_BODY_MAX) return new Response("Body too large", { status: 413 })

  const body = await readBody(request.body, WEBHOOK_BODY_MAX)

  if (!body) return new Response("Body too large", { status: 413 })

  const bot = await getAgentByName(env.BOT_AGENT, botAgentName(target.userId, target.botId))

  const status = await bot.webhookDelivery(target.hookId, target.secret, {
    body,
    headers: deliveryHeaders(request.headers),
  })

  const text = {
    200: "Received; nothing to run",
    202: "Accepted",
    401: "Missing, invalid or expired signature",
    404: "Not found",
    409: "Busy with the last delivery; retry shortly",
  } satisfies Record<WebhookStatus, string>

  return new Response(text[status], { status })
}
