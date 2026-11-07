import { botAgentName, ownsInstance, parseAgentPath } from "@kriyabot/auth/access"
import { identify } from "@kriyabot/auth/session"
import { verifyTurnToken } from "@kriyabot/auth/turn-token"
import { deliveryId, parseWebhookPath, WEBHOOK_BODY_MAX } from "@kriyabot/triggers/webhooks"
import handler from "@tanstack/react-start/server-entry"
import { getAgentByName, routeAgentRequest } from "agents"
import { z } from "zod"

/** `POST /runner/pair`'s body. */
const PairRunnerRequest = z.object({
  pairToken: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(80),
})

export { BotAgent } from "./durable-objects/bot-agent"
export { RoomAgent } from "./durable-objects/room-agent"
export { RunnerHub } from "./durable-objects/runner-hub"
export { Sandbox } from "./durable-objects/sandbox"
export { UserHub } from "./durable-objects/user-hub"

/**
 * `/runner/...`: the local runner. `POST /runner/pair` spends a pairing token from Settings
 * (`<userId>.<code>`) and returns the runner's credentials; `/runner/connect` is its WebSocket,
 * authorised by `Bearer <userId>.<runnerId>.<secret>`.
 */
async function runner(request: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === "/runner/pair" && request.method === "POST") {
    const body = PairRunnerRequest.safeParse(await request.json().catch(() => null))

    if (!body.success)
      return Response.json({ error: "Send a pairing code and a name" }, { status: 400 })

    const [userId = "", code = ""] = body.data.pairToken.split(".")
    const paired = userId ? await env.RUNNER_HUB.getByName(userId).pair(code, body.data.name) : null

    if (!paired)
      return Response.json({ error: "That pairing code is wrong or expired" }, { status: 401 })

    return Response.json({ userId, runnerId: paired.runnerId, secret: paired.secret })
  }

  if (url.pathname === "/runner/connect") {
    const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? ""
    const [userId = "", runnerId = "", secret = ""] = token.split(".")

    if (!userId || !runnerId || !secret) return new Response("Unauthorized", { status: 401 })

    const forwarded = new Request(request)

    forwarded.headers.set("x-runner-id", runnerId)
    forwarded.headers.set("x-runner-secret", secret)

    return env.RUNNER_HUB.getByName(userId).fetch(forwarded)
  }

  return new Response("Not found", { status: 404 })
}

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

    if (url.pathname.startsWith("/runner/")) return runner(request, env, url)

    const target = parseAgentPath(new URL(request.url).pathname)

    if (!target) return handler.fetch(request)

    const user = await identify(request, env)

    if (!user) return new Response("Unauthorized", { status: 401 })

    if (!ownsInstance(user.id, target)) return new Response("Forbidden", { status: 403 })

    return (await routeAgentRequest(request, env)) ?? new Response("Not found", { status: 404 })
  },
} satisfies ExportedHandler<Env>
