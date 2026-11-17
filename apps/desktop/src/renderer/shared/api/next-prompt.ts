import { useQuery } from "@tanstack/react-query"
import type { NextPrompt } from "@vex/core/protocol/bot-socket"

import { useBotCommands } from "@/shared/hooks/use-bot-commands"

import { useBotAccount } from "./bot-connection"
import { botLiveKeys } from "./bot-realtime"

/**
 * A generated next prompt for a chat's newest finished turn, fetched once per turn (the BotAgent
 * keeps it too). Off while `turnId` is null; a failure just means no suggestion.
 */
export function useNextPrompt(
  botId: number,
  threadId: number,
  turnId: number | null,
): NextPrompt | null {
  const { userId } = useBotAccount()
  const commands = useBotCommands(botId)

  const suggestion = useQuery({
    queryKey: botLiveKeys.nextPrompt(userId, botId, threadId, turnId ?? 0),
    queryFn: () => commands.query<NextPrompt>("nextPrompt", [{ threadId, turnId }]),
    enabled: turnId !== null,
    staleTime: Infinity,
    retry: false,
  })

  return suggestion.data ?? null
}
