import {
  type AgentTarget,
  ownsInstance,
  parseBotAgentName,
  parseRoomAgentName,
} from "@vex/core/auth/access"
import { WorkosUnavailable, identify } from "@vex/server/auth/workos"
import { getAgentByName, routeAgentRequest } from "agents"

/**
 * A bot or room socket reaches only a bot or room the user's hub still has, so a deleted or
 * made-up id never wakes an empty BotAgent or RoomAgent. Hubs pass through; ownership is already
 * checked.
 */
async function knownAgent(env: Env, userId: string, target: AgentTarget): Promise<boolean> {
  if (target.agent === "bot-agent") {
    const bot = parseBotAgentName(target.instance)

    if (!bot) return false

    return (await getAgentByName(env.USER_HUB, userId)).hasBot(bot.botId)
  }

  if (target.agent === "room-agent") {
    const room = parseRoomAgentName(target.instance)

    if (!room) return false

    return (await getAgentByName(env.USER_HUB, userId)).hasRoom(room.roomId)
  }

  return true
}

/** Authorizes an agent socket against the current account and roster before forwarding it. */
export async function agentRequest(
  request: Request,
  env: Env,
  url: URL,
  target: AgentTarget,
): Promise<Response> {
  const origin = request.headers.get("Origin")
  const bearer = /^Bearer \S+$/i.test(request.headers.get("Authorization") ?? "")

  if (origin && !bearer && origin !== new URL(env.VEX_ORIGIN).origin) {
    return new Response("Forbidden", { status: 403 })
  }

  // The app uses the hibernating wire, where every message can be authorized.
  if (url.searchParams.get("__agents_transport") === "capnweb")
    return new Response("Unsupported transport", { status: 400 })

  const user = await identify(request, env).catch((error: unknown) => {
    if (error instanceof WorkosUnavailable) return error

    throw error
  })

  if (user instanceof WorkosUnavailable) return new Response(user.message, { status: 503 })

  if (!user) return new Response("Unauthorized", { status: 401 })

  if (!ownsInstance(user.id, target)) return new Response("Forbidden", { status: 403 })

  const known = await knownAgent(env, user.id, target)

  if (!known) return new Response("Not found", { status: 404 })

  return (await routeAgentRequest(request, env)) ?? new Response("Not found", { status: 404 })
}
