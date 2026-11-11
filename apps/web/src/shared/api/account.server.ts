import { botAgentName } from "@kriyabot/auth/access"
import { identify } from "@kriyabot/auth/session"
import { redirect } from "@tanstack/react-router"
import { getRequest, setResponseHeader } from "@tanstack/react-start/server"
import { getAgentByName } from "agents"
import { env } from "cloudflare:workers"

/**
 * Resolves only the authenticated account's hub; rejects stale account-scoped requests. Reads
 * check the session and the disabled flag only (`identify`); roles stay with the DO methods
 * that need them.
 */
export async function accountHub(expectedUserId: string) {
  setResponseHeader("Cache-Control", "private, no-store")

  const user = await identify(getRequest(), env)

  // A redirect, not an error: loaders rethrow it and the query cache navigates on it.
  if (!user || user.id !== expectedUserId) throw redirect({ to: "/sign-in" })

  return getAgentByName(env.USER_HUB, user.id)
}

/**
 * Resolves a bot of the authenticated account. Ownership comes from the DO name
 * (`<userId>:<botId>`, the same rule `/agents` sockets use); the hub's `hasBot` check keeps an
 * unknown or deleted bot id from waking an empty BotAgent.
 */
export async function accountBot(userId: string, botId: number) {
  const hub = await accountHub(userId)

  const known = await hub.hasBot(botId)

  if (!known) throw new Error("Bot not found.")

  return getAgentByName(env.BOT_AGENT, botAgentName(userId, botId))
}
