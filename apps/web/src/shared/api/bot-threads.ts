import { ServerMessage, type ThreadSummary } from "@kriyabot/protocol/bot-socket"
import { useAgent } from "agents/react"
import { useCallback, useState } from "react"

/** One bot's chat list, live: loaded on connect, then replaced by every `threads` broadcast. */
export function useBotThreads(userId: string, botId: number) {
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null)

  const bot = useAgent({
    agent: "bot-agent",
    name: `${userId}:${botId}`,
    onMessage: (event: MessageEvent) => {
      try {
        const message = ServerMessage.safeParse(JSON.parse(String(event.data)))

        if (message.success && message.data.type === "threads") setThreads(message.data.threads)
      } catch {
        // Not JSON: an agents SDK frame this hook does not read.
      }
    },
    onOpen: () => {
      void bot.call<ThreadSummary[]>("listThreads").then(setThreads)
    },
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

  return { threads, create, rename, archive }
}

export type BotThreads = ReturnType<typeof useBotThreads>
