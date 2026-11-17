import type { Bot } from "@vex/core/protocol/hub-socket"

/** The cached roster with one bot changed: an optimistic update before its write lands. */
export function updateCachedBot(
  bots: Bot[] | undefined,
  botId: number,
  change: (bot: Bot) => Bot,
): Bot[] | undefined {
  return bots?.map((bot) => (bot.id === botId ? change(bot) : bot))
}
