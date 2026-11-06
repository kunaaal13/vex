import { ownsInstance, parseAgentPath } from "@kriyabot/auth/access"
import { identify } from "@kriyabot/auth/session"
import handler from "@tanstack/react-start/server-entry"
import { routeAgentRequest } from "agents"

export { BotAgent } from "./durable-objects/bot-agent"
export { UserHub } from "./durable-objects/user-hub"

export default {
  async fetch(request, env) {
    const target = parseAgentPath(new URL(request.url).pathname)

    if (!target) return handler.fetch(request)

    const user = await identify(request, env)

    if (!user) return new Response("Unauthorized", { status: 401 })

    if (!ownsInstance(user.id, target)) return new Response("Forbidden", { status: 403 })

    return (await routeAgentRequest(request, env)) ?? new Response("Not found", { status: 404 })
  },
} satisfies ExportedHandler<Env>
