import { engineById } from "@kriyabot/engines/catalog"
import type { CliCommands } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { useQuery } from "@tanstack/react-query"

import { useBotCommands } from "@/shared/hooks/use-bot-commands"

import { useBotAccount } from "./bot-connection"
import { botLiveKeys } from "./bot-realtime"

/**
 * The slash commands a CLI bot's engine offered at its last session, kept fresh by its socket.
 * Null for an API bot, before the CLI's first turn, and after the bot moved to another engine.
 */
export function useCliCommands(bot: Bot): CliCommands | null {
  const { userId } = useBotAccount()
  const commands = useBotCommands(bot.id)

  const cli = engineById(bot.engineId)?.kind === "cli"

  const list = useQuery({
    queryKey: botLiveKeys.commands(userId, bot.id),
    queryFn: () => commands.query<CliCommands | null>("cliCommands"),
    staleTime: Infinity,
    enabled: cli,
  })

  return cli && list.data?.engineId === bot.engineId ? list.data : null
}
