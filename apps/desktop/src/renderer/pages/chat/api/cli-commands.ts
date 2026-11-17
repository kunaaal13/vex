import { useQuery } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import { engineById } from "@vex/core/engines/catalog"
import type { CliCommands } from "@vex/core/engines/commands-schema"

import { useBotAccount } from "@/shared/api/bot-connection"
import { botLiveKeys } from "@/shared/api/bot-realtime"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"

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
