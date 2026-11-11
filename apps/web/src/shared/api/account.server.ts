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
 * (`<userId>:<botId>`, the same rule `/agents` sockets use), not a roster read. Tradeoff: an
 * unknown or deleted bot ID reaches an empty BotAgent rather than "Bot not found"; a cheap
 * `hasBot` check on UserHub would restore that defense for both paths.
 */
export async function accountBot(userId: string, botId: number) {
  await accountHub(userId)

  return getAgentByName(env.BOT_AGENT, botAgentName(userId, botId))
}
