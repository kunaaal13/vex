import { botAgentName, ownsInstance, parseAgentPath } from "@kriyabot/auth/access"
import { identify } from "@kriyabot/auth/session"
import { verifyTurnToken } from "@kriyabot/auth/turn-token"
import { deliveryId, parseWebhookPath, WEBHOOK_BODY_MAX } from "@kriyabot/triggers/webhooks"
import handler from "@tanstack/react-start/server-entry"
import { getAgentByName, routeAgentRequest } from "agents"

export { BotAgent } from "./durable-objects/bot-agent"
export { Sandbox } from "./durable-objects/sandbox"
export { UserHub } from "./durable-objects/user-hub"

/** `/hooks/...`: a webhook delivery. The URL is the credential; the BotAgent checks it. */
async function webhook(request: Request, env: Env, url: URL): Promise<Response> {
  const target = parseWebhookPath(url.pathname)

  if (!target) return new Response("Not found", { status: 404 })

  if (request.method !== "POST") return new Response("Use POST", { status: 405 })

  const body = await request.text()

  if (body.length > WEBHOOK_BODY_MAX) return new Response("Body too large", { status: 413 })

  const bot = await getAgentByName(env.BOT_AGENT, botAgentName(target.userId, target.botId))
  const status = await bot.webhookDelivery(target.hookId, target.secret, {
    body,
    contentType: request.headers.get("content-type"),
    deliveryId: deliveryId(request.headers),
  })
  const text: Record<number, string> = {
    202: "Accepted",
    404: "Not found",
    409: "Busy with the last delivery; retry shortly",
  }

  return new Response(text[status] ?? "Error", { status })
}

/** `/gw/mcp`: the tool gateway for engines outside the Worker. Auth is the turn token, not a session. */
async function gateway(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 })

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? ""
  const claims = token ? await verifyTurnToken(env.GATEWAY_SECRET, token, Date.now()) : null

  if (!claims) return new Response("Unauthorized", { status: 401 })

  const bot = await getAgentByName(env.BOT_AGENT, botAgentName(claims.userId, claims.botId))
  const response = await bot.gatewayRequest(claims.turnId, await request.text())

  return response === null
    ? new Response(null, { status: 202 })
    : new Response(response, { headers: { "Content-Type": "application/json" } })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === "/gw/mcp") return gateway(request, env)

    if (url.pathname.startsWith("/hooks/")) return webhook(request, env, url)

    const target = parseAgentPath(new URL(request.url).pathname)

    if (!target) return handler.fetch(request)

    const user = await identify(request, env)

    if (!user) return new Response("Unauthorized", { status: 401 })

    if (!ownsInstance(user.id, target)) return new Response("Forbidden", { status: 403 })

    return (await routeAgentRequest(request, env)) ?? new Response("Not found", { status: 404 })
  },
} satisfies ExportedHandler<Env>
