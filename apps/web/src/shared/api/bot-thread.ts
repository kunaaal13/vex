import { type ApprovalCard, reduceCards } from "@kriyabot/chat/cards"
import { type ChatMessage, reduce } from "@kriyabot/chat/messages"
import { reduceToolCalls, type ToolCallView } from "@kriyabot/chat/tool-calls"
import { type AnswerInput, ServerMessage } from "@kriyabot/protocol/bot-socket"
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

/** Everything the chat shows, folded from the same events the server stores. */
export interface ThreadView {
  messages: ChatMessage[]
  cards: ApprovalCard[]
  toolCalls: ToolCallView[]
  /** A turn is running: its last event is not `done` or `error`. */
  running: boolean
  /** The running turn's reasoning so far, for the thinking indicator; cleared when text arrives. */
  reasoning: string
}

const EMPTY: ThreadView = { messages: [], cards: [], toolCalls: [], running: false, reasoning: "" }

function fold(view: ThreadView, record: EventRecord): ThreadView {
  return {
    messages: reduce(view.messages, record),
    cards: reduceCards(view.cards, record),
    toolCalls: reduceToolCalls(view.toolCalls, record),
    running: record.event.type !== "done" && record.event.type !== "error",
    reasoning:
      record.event.type === "reasoning"
        ? (view.reasoning + record.event.delta).slice(-2000)
        : record.event.type === "user_msg" || record.event.type === "text"
          ? ""
          : view.reasoning,
  }
}

/**
 * One bot thread, live. On every (re)connect it replays events after the last one it applied,
 * buffering live broadcasts until the replay lands, so nothing is missed or applied twice.
 */
export function useBotThread(userId: string, botId: number, threadId: number) {
  const [view, setView] = useState<ThreadView>(EMPTY)
  const [error, setError] = useState<string | null>(null)

  const lastSeq = useRef(0)
  const replaying = useRef(true)
  const buffered = useRef<EventRecord[]>([])

  const apply = useCallback((records: readonly EventRecord[]) => {
    const fresh = records.filter((record) => record.seq > lastSeq.current)

    if (fresh.length === 0) return

    lastSeq.current = fresh.at(-1)?.seq ?? lastSeq.current

    setView((current) => fresh.reduce(fold, current))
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

  const answer = useCallback(
    async (input: AnswerInput) => {
      try {
        await bot.call("answer", [input])
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not answer")
      }
    },
    [bot],
  )

  return { ...view, error, send, answer, busy: view.running }
}
