import { type ChatMessage, reduce } from "@kriyabot/chat/messages"
import { ServerMessage } from "@kriyabot/protocol/bot-socket"
import type { EventRecord } from "@kriyabot/protocol/event-log"
import { useAgent } from "agents/react"
import { useCallback, useRef, useState } from "react"

function parseServerMessage(data: unknown): ServerMessage | null {
  try {
    const parsed = ServerMessage.safeParse(JSON.parse(String(data)))

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/**
 * One bot thread, live. On every (re)connect it replays events after the last one it applied,
 * buffering live broadcasts until the replay lands, so nothing is missed or applied twice.
 */
export function useBotThread(userId: string, botId: number, threadId: number) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [error, setError] = useState<string | null>(null)

  const lastSeq = useRef(0)
  const replaying = useRef(true)
  const buffered = useRef<EventRecord[]>([])

  const apply = useCallback((records: readonly EventRecord[]) => {
    const fresh = records.filter((record) => record.seq > lastSeq.current)

    if (fresh.length === 0) return

    lastSeq.current = fresh.at(-1)?.seq ?? lastSeq.current

    setMessages((current) => fresh.reduce(reduce, current))
  }, [])

  const bot = useAgent({
    agent: "bot-agent",
    name: `${userId}:${botId}`,
    onMessage: (event: MessageEvent) => {
      const message = parseServerMessage(event.data)

      if (message?.type !== "events" || message.threadId !== threadId) return

      if (replaying.current) buffered.current.push(...message.events)
      else apply(message.events)
    },
    onOpen: () => {
      replaying.current = true
      buffered.current = []

      void (async () => {
        try {
          apply(
            await bot.call<EventRecord[]>("subscribe", [{ threadId, fromSeq: lastSeq.current }]),
          )
          apply(buffered.current.toSorted((a, b) => a.seq - b.seq))
          setError(null)
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not load the thread")
        } finally {
          buffered.current = []
          replaying.current = false
        }
      })()
    },
  })

  const send = useCallback(
    async (text: string) => {
      setError(null)

      try {
        await bot.call("send", [{ threadId, text, clientId: crypto.randomUUID() }])
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not send")
      }
    },
    [bot, threadId],
  )

  const busy = messages.at(-1)?.status === "streaming" || messages.at(-1)?.role === "user"

  return { messages, error, send, busy }
}
