import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import { useQuery } from "@tanstack/react-query"
import { useCallback } from "react"

import { useBotStream } from "@/shared/hooks/use-bot-stream"

import { useBotAccount } from "./bot-connection"
import { botLiveKeys } from "./bot-realtime"

/** One shared chat-list snapshot per bot of the signed-in account, reconciled by its socket. */
export function useBotThreads(botId: number) {
  const { userId } = useBotAccount()
  const bot = useBotStream(botId)
  const list = useQuery({
    queryKey: botLiveKeys.threads(userId, botId),
    queryFn: () => bot.query<ThreadSummary[]>("listThreads"),
    staleTime: Infinity,
  })

  const create = useCallback(() => bot.call<ThreadSummary>("createThread"), [bot])

  const rename = useCallback(
    async (threadId: number, title: string) => {
      await bot.call("renameThread", [{ threadId, title }])
    },
    [bot],
  )

  const archive = useCallback(
    async (threadId: number) => {
      await bot.call("archiveThread", [{ threadId }])
    },
    [bot],
  )

  return {
    threads: list.data ?? null,
    error: list.error,
    retry: list.refetch,
    create,
    rename,
    archive,
  }
}

/** Chat-list state and commands shared by navigation and conversation controls. */
export type BotThreads = ReturnType<typeof useBotThreads>
