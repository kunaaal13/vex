import type { BrowserScreen } from "@kriyabot/protocol/bot-socket"
import { useQuery } from "@tanstack/react-query"

import { useBotStream } from "@/shared/hooks/use-bot-stream"

import { botLiveKeys } from "./bot-realtime"

/** Observes only this thread's screen on the shared bot socket, with account-scoped reads. */
export function useAgentScreen(userId: string, botId: number, threadId: number) {
  const bot = useBotStream(botId)

  return useQuery({
    queryKey: botLiveKeys.screen(userId, botId, threadId),
    queryFn: () => bot.query<BrowserScreen | null>("screen", [{ threadId }]),
    staleTime: Infinity,
    gcTime: 0,
  })
}
