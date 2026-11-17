import { parseBotAgentName } from "@vex/core/auth/access"
import { getAgentByName } from "agents"

import type { BotHost } from "./host"

/**
 * Whether the user paused this bot (`bots.paused` in their hub). Background work asks before it
 * starts; chats the user starts never do. A hub that cannot be asked counts as not paused.
 */
export async function botPaused(host: BotHost): Promise<boolean> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return false

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const bot = await hub.getBot(owner.botId).catch(() => null)

  return bot?.paused === true
}
