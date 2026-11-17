import { useQuery } from "@tanstack/react-query"
import type { BrowserScreen } from "@vex/core/browser/schema"

import { useBotAccount } from "@/shared/api/bot-connection"
import { botLiveKeys } from "@/shared/api/bot-realtime"
import { useBotStream } from "@/shared/hooks/use-bot-stream"

/** Observes only this thread's screen on the shared bot socket, with account-scoped reads. */
export function useAgentScreen(botId: number, threadId: number) {
  const { userId } = useBotAccount()
  const bot = useBotStream(botId)

  return useQuery({
    queryKey: botLiveKeys.screen(userId, botId, threadId),
    queryFn: () => bot.query<BrowserScreen | null>("screen", [{ threadId }]),
    staleTime: Infinity,
    gcTime: 0,
  })
}
