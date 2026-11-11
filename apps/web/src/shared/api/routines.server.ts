import { botAgentName } from "@kriyabot/auth/access"
import type { Routine } from "@kriyabot/protocol/routines"
import { getAgentByName } from "agents"
import { env } from "cloudflare:workers"

import { accountHub } from "./account.server"

/** One bot's routines on the overview, or why they could not be read. */
export interface BotRoutinesOverview {
  botId: number
  name: string
  routines: Routine[] | null
  error: string | null
}

/**
 * Every bot's routines for the signed-in account: the session is checked once, the bots are listed
 * once, and each BotAgent is asked in parallel. One bot failing does not hide the others.
 */
export async function routinesOverview(userId: string): Promise<BotRoutinesOverview[]> {
  const hub = await accountHub(userId)

  const bots = await hub.listBots()

  const results = await Promise.allSettled(
    bots.map(async (bot) =>
      (await getAgentByName(env.BOT_AGENT, botAgentName(userId, bot.id))).listRoutines(),
    ),
  )

  return bots.map((bot, index) => {
    const result = results[index]

    if (result?.status === "fulfilled") {
      return { botId: bot.id, name: bot.name, routines: result.value, error: null }
    }

    return {
      botId: bot.id,
      name: bot.name,
      routines: null,
      error: "Could not load this bot's routines. Try refreshing.",
    }
  })
}
