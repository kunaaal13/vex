import { botAgentName, ownsInstance, parseAgentPath } from "@kriyabot/auth/access"
import { identify } from "@kriyabot/auth/session"
import { verifyTurnToken } from "@kriyabot/auth/turn-token"
import handler from "@tanstack/react-start/server-entry"
import { getAgentByName, routeAgentRequest } from "agents"

export { BotAgent } from "./durable-objects/bot-agent"
export { Sandbox } from "./durable-objects/sandbox"
export { UserHub } from "./durable-objects/user-hub"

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
    if (new URL(request.url).pathname === "/gw/mcp") return gateway(request, env)

    const target = parseAgentPath(new URL(request.url).pathname)

    if (!target) return handler.fetch(request)

    const user = await identify(request, env)

    if (!user) return new Response("Unauthorized", { status: 401 })

    if (!ownsInstance(user.id, target)) return new Response("Forbidden", { status: 403 })

    return (await routeAgentRequest(request, env)) ?? new Response("Not found", { status: 404 })
  },
} satisfies ExportedHandler<Env>
