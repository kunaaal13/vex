import { setResponseHeader } from "@tanstack/react-start/server"
import { getAgentByName } from "agents"
import { env } from "cloudflare:workers"

import { getSessionUser } from "@/shared/auth/session.functions"

/** Resolves only the authenticated account's hub; rejects stale account-scoped requests. */
export async function accountHub(expectedUserId: string) {
  setResponseHeader("Cache-Control", "private, no-store")

  const user = await getSessionUser()

  if (!user || user.id !== expectedUserId) throw new Error("Sign in again to load your data.")

  return getAgentByName(env.USER_HUB, user.id)
}

/** Resolves a bot only after checking the current account's roster. */
export async function accountBot(userId: string, botId: number) {
  const hub = await accountHub(userId)

  const bots = await hub.listBots()

  if (!bots.some((bot) => bot.id === botId)) throw new Error("Bot not found.")

  return getAgentByName(env.BOT_AGENT, `${userId}:${botId}`)
}
