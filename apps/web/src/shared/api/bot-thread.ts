import { type ApprovalCard, reduceCards } from "@kriyabot/chat/cards"
import { type ChatMessage, reduce } from "@kriyabot/chat/messages"
import { type PlanView, reducePlans } from "@kriyabot/chat/plans"
import { reduceToolCalls, type ToolCallView } from "@kriyabot/chat/tool-calls"
import { reduceTurnTimes, type TurnTime } from "@kriyabot/chat/turn-times"
import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import {
  type AnswerInput,
  type SendInput,
  ServerMessage,
  type ThreadQueue,
  type UsageLimit,
} from "@kriyabot/protocol/bot-socket"
import type { EventRecord } from "@kriyabot/protocol/event-log"
import { errorMessage } from "@kriyabot/shared/errors"
import { isUndefined } from "@kriyabot/shared/guards"
import { useAgent } from "agents/react"
import { useCallback, useEffect, useRef, useState } from "react"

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
  /** Each turn's latest plan (CLI task lists). */
  plans: PlanView[]
  /**
   * How full the context was at its last report. CLIs report the window `size`; API engines
   * report only the tokens `used` (size null), and the chat takes the size from models.dev.
   */
  context: { used: number; size: number | null } | null
  /** Each turn's start and end, for "Worked for …". */
  turnTimes: TurnTime[]
}

const EMPTY: ThreadView = {
  messages: [],
  cards: [],
  toolCalls: [],
  running: false,
  reasoning: "",
  plans: [],
  context: null,
  turnTimes: [],
}

/** Status reports that arrive during a turn without saying whether it still runs. */
const SIDE_EVENTS = new Set(["plan", "context", "usage"])

function fold(view: ThreadView, record: EventRecord): ThreadView {
  return {
    messages: reduce(view.messages, record),
    cards: reduceCards(view.cards, record),
    toolCalls: reduceToolCalls(view.toolCalls, record),
    running: SIDE_EVENTS.has(record.event.type)
      ? view.running
      : record.event.type !== "done" && record.event.type !== "error",
    reasoning: nextReasoning(view.reasoning, record),
    plans: reducePlans(view.plans, record),
    turnTimes: reduceTurnTimes(view.turnTimes, record),
    context: nextContext(view.context, record),
  }
}

/** A CLI's `context` report, or an API turn's `usage` with the last request's tokens. */
function nextContext(context: ThreadView["context"], record: EventRecord): ThreadView["context"] {
  if (record.event.type === "context") return { used: record.event.used, size: record.event.size }

  if (record.event.type === "usage" && !isUndefined(record.event.contextTokens))
    return { used: record.event.contextTokens, size: null }

  return context
}

/** The running turn's reasoning: grows with each delta, clears when a message or its text starts. */
function nextReasoning(reasoning: string, record: EventRecord): string {
  if (record.event.type === "reasoning") return (reasoning + record.event.delta).slice(-2000)

  if (record.event.type === "user_msg" || record.event.type === "text") return ""

  return reasoning
}

/**
 * One bot thread, live. On every (re)connect it replays events after the last one it applied,
 * buffering live broadcasts until the replay lands, so nothing is missed or applied twice.
 */
export function useBotThread(userId: string, botId: number, threadId: number) {
  const [view, setView] = useState<ThreadView>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [queue, setQueue] = useState<ThreadQueue>({ items: [], paused: false })
  const [limit, setLimit] = useState<UsageLimit | null>(null)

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

      if (message?.type === "limit" && message.threadId === threadId) {
        setLimit(message.limit)

        return
      }

      if (message?.type === "queue" && message.threadId === threadId) {
        setQueue({ items: message.items, paused: message.paused })

        return
      }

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
          setQueue(await bot.call<ThreadQueue>("listQueue", [{ threadId }]))
          setLimit(await bot.call<UsageLimit | null>("limitState", [{ threadId }]))
          apply(buffered.current.toSorted((a, b) => a.seq - b.seq))
          setError(null)
        } catch (cause) {
          setError(errorMessage(cause, "Could not load the thread"))
        } finally {
          buffered.current = []
          replaying.current = false
        }
      })()
    },
  })

  /** Sends the user's text and any uploaded files (`AttachmentRef`s from `useAttachments`). */
  const send = useCallback(
    async (text: string, attachments: readonly AttachmentRef[] = []) => {
      setError(null)

      try {
        const input: SendInput = {
          threadId,
          text,
          clientId: crypto.randomUUID(),
          attachments: [...attachments],
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }

        await bot.call("send", [input])
      } catch (cause) {
        setError(errorMessage(cause, "Could not send"))
      }
    },
    [bot, threadId],
  )

  /** Runs one queue or stop action on the bot, reporting a failure like a send. */
  const act = useCallback(
    async (method: "stop" | "steer" | "unqueue" | "resumeQueue" | "dismissLimit", id?: number) => {
      try {
        await bot.call(method, [isUndefined(id) ? { threadId } : { threadId, id }])
      } catch (cause) {
        setError(errorMessage(cause, "That did not work"))
      }
    },
    [bot, threadId],
  )

  const answer = useCallback(
    async (input: AnswerInput) => {
      try {
        await bot.call("answer", [input])
      } catch (cause) {
        setError(errorMessage(cause, "Could not answer"))
      }
    },
    [bot],
  )

  // Reading a finished chat marks it seen, so its replies leave the inbox.
  useEffect(() => {
    if (view.running || lastSeq.current === 0 || document.visibilityState !== "visible") return

    void bot.call("markSeen", [{ threadId, seq: lastSeq.current }]).catch(() => undefined)
  }, [bot, threadId, view.messages, view.running])

  return {
    ...view,
    error,
    send,
    answer,
    busy: view.running,
    queue,
    stop: () => act("stop"),
    steer: (id: number) => act("steer", id),
    unqueue: (id: number) => act("unqueue", id),
    resumeQueue: () => act("resumeQueue"),
    limit,
    dismissLimit: () => act("dismissLimit"),
    setLimitResume: async (on: boolean) => {
      try {
        await bot.call("setLimitResume", [{ threadId, on }])
      } catch (cause) {
        setError(errorMessage(cause, "That did not work"))
      }
    },
  }
}
