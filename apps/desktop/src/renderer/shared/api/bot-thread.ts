import type { AttachmentRef } from "@vex/core/attachments/schema"
import { type ApprovalCard, reduceCards } from "@vex/core/chat/cards"
import { type ChangesView, reduceChanges } from "@vex/core/chat/changes"
import { type EngineSwitchView, reduceEngineSwitches } from "@vex/core/chat/engine-fallback"
import type { EventRecord } from "@vex/core/chat/events"
import {
  type ChangesPatch,
  type HistoryPage,
  type HistoryAfterPage,
  type ThreadReplay,
  type ThreadWindow,
  type ToolCallDetail,
} from "@vex/core/chat/history-schema"
import { type ChatMessage, reduce, TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
import { type PlanView, reducePlans } from "@vex/core/chat/plans"
import { type ThreadQueue } from "@vex/core/chat/queue-schema"
import { type SendInput } from "@vex/core/chat/schema"
import { type ChatNote, reduceNotes } from "@vex/core/chat/side-chats"
import { reduceToolCalls, type ToolCallView } from "@vex/core/chat/tool-calls"
import { reduceTurnTimes, type TurnTime } from "@vex/core/chat/turn-times"
import type { RestoreResult } from "@vex/core/engines/events"
import { type UsageLimit } from "@vex/core/engines/limit-schema"
import { type AnswerInput } from "@vex/core/rules/schema"
import { describeFailure } from "@vex/core/shared/failure"
import { isUndefined } from "@vex/core/shared/guards"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import type { BotClose } from "@/shared/api/bot-socket-pool"
import { useAbortable } from "@/shared/hooks/use-abortable"
import { useBotStream } from "@/shared/hooks/use-bot-stream"
import { useEventListener } from "@/shared/hooks/use-event-listener"
import { mergeChatMessages } from "@/shared/lib/merge-chat-messages"
import { browserTimezone } from "@/shared/lib/timezone"

import {
  initialThreadReplay,
  transitionThreadReplay,
  type ThreadReplayAction,
} from "./bot-thread-replay"

/** Everything the chat shows, folded from the same events the server stores. */
export interface ThreadView {
  messages: readonly ChatMessage[]
  cards: readonly ApprovalCard[]
  toolCalls: readonly ToolCallView[]
  /** A turn is running: its last event is not `done` or `error`. */
  running: boolean
  /** The running turn's reasoning so far, for the thinking indicator; cleared when text arrives. */
  reasoning: string
  /** Each turn's latest plan (CLI task lists). */
  plans: readonly PlanView[]
  /**
   * How full the context was at its last report. CLIs report the window `size`; API engines
   * report only the tokens `used` (size null), and the chat takes the size from models.dev.
   */
  context: { used: number; size: number | null } | null
  /** Each turn's start and end, for "Worked for …". */
  turnTimes: readonly TurnTime[]
  /** What each CLI turn changed in the bot's folder. */
  changes: readonly ChangesView[]
  /** Notes side chats brought back into this chat. */
  notes: readonly ChatNote[]
  /** Turns that moved to a fallback engine, shown as dividers. */
  switches: readonly EngineSwitchView[]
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
  changes: [],
  notes: [],
  switches: [],
}

const EMPTY_QUEUE: ThreadQueue = { items: [], paused: false }
const EMPTY_WINDOW: ThreadWindow = { fromTurn: 0, hasEarlier: false }

/**
 * The chat's socket: `open` streams, `lost` reconnects on its own, and `ended` and `disabled` are
 * final — only signing in again, or the account being turned back on, brings the chat back.
 */
export type ConnectionState = "open" | BotClose

interface HistoryView {
  view: ThreadView
  fromTurn: number
  throughTurn: number
  hasEarlier: boolean
}

/**
 * Events that arrive during or after a turn without saying whether it still runs: status reports,
 * and a side chat's note, which may join a turn that already ended.
 */
const SIDE_EVENTS = new Set(["plan", "context", "usage", "changes", "note", "engine_switch"])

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
    changes: reduceChanges(view.changes, record),
    notes: reduceNotes(view.notes, record),
    switches: reduceEngineSwitches(view.switches, record),
  }
}

/** A CLI's `context` report, or an API turn's `usage` with the last request's tokens. */
function nextContext(context: ThreadView["context"], record: EventRecord): ThreadView["context"] {
  if (record.event.type === "context") return { used: record.event.used, size: record.event.size }

  if (record.event.type === "usage" && !isUndefined(record.event.contextTokens))
    return { used: record.event.contextTokens, size: null }

  return context
}

/**
 * An older page folded on its own, placed before what is shown. Pages hold whole turns, so the two
 * never share a message, call, card, plan or turn; the live state comes from the newer view.
 */
function prepend(older: ThreadView, view: ThreadView): ThreadView {
  return {
    ...view,
    messages: [...older.messages, ...view.messages],
    cards: [...older.cards, ...view.cards],
    toolCalls: [...older.toolCalls, ...view.toolCalls],
    plans: [...older.plans, ...view.plans],
    turnTimes: [...older.turnTimes, ...view.turnTimes],
    changes: [...older.changes, ...view.changes],
    notes: [...older.notes, ...view.notes],
    switches: [...older.switches, ...view.switches],
    context: view.context ?? older.context,
  }
}

/** The running turn's reasoning: grows with each delta, clears when a message or its text starts. */
function nextReasoning(reasoning: string, record: EventRecord): string {
  if (record.event.type === "reasoning") return (reasoning + record.event.delta).slice(-2000)

  if (record.event.type === "user_msg" || record.event.type === "text") return ""

  return reasoning
}

/**
 * One bot thread, live. It opens on the chat's latest turns (`loadEarlier` pages older ones). On
 * every reconnect it replays events after the last one it applied, buffering live broadcasts until
 * the replay lands, so nothing is missed or applied twice. Tool chips carry previews;
 * `toolDetail` fetches a call's whole input and result.
 */
export function useBotThread(
  botId: number,
  threadId: number,
  { markSeen = true, includeTrail = false }: { markSeen?: boolean; includeTrail?: boolean } = {},
) {
  const { pool } = useBotAccount()

  const [view, setView] = useState<ThreadView>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [queue, setQueue] = useState<ThreadQueue>(EMPTY_QUEUE)
  const [limit, setLimit] = useState<UsageLimit | null>(null)
  const [paging, setPaging] = useState<ThreadWindow>(EMPTY_WINDOW)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [ready, setReady] = useState(false)
  const [connection, setConnection] = useState<ConnectionState>("open")
  const [trailMessages, setTrailMessages] = useState<readonly ChatMessage[]>([])
  const [historyView, setHistoryView] = useState<HistoryView | null>(null)
  const replayState = useRef(initialThreadReplay())
  const loadingPages = useRef(false)
  /** Retires in-flight page loads when the thread is swapped under this hook instance. */
  const pageEpoch = useRef(0)

  /** The oldest turn shown; events of older turns (a late answer to an old card) are skipped. */
  const floorTurn = useRef(0)

  /** The model owns replay bookkeeping; React owns the event projections it releases. */
  const advanceReplay = useCallback((action: ThreadReplayAction) => {
    const next = transitionThreadReplay(replayState.current, action, floorTurn.current)

    replayState.current = next.state

    if (next.resetView) {
      floorTurn.current = 0
      setView(EMPTY)
    }

    const fresh = next.records

    if (fresh.length === 0) return

    setView((current) => fresh.reduce(fold, current))
    setHistoryView((current) => {
      if (!current) return current

      const inWindow = fresh.filter(
        (record) => record.turnId >= current.fromTurn && record.turnId <= current.throughTurn,
      )

      return inWindow.length ? { ...current, view: inWindow.reduce(fold, current.view) } : current
    })
  }, [])

  /** One replay per connection; a reconnect or unmount retires the one in flight. */
  const replays = useAbortable()
  const historyScope = useAbortable()

  const revisions = useRef({ queue: 0, limit: 0 })

  const bot = useBotStream(botId, {
    onMessage: (message) => {
      if (message.type === "limit" && message.threadId === threadId) {
        revisions.current.limit += 1
        setLimit(message.limit)

        return
      }

      if (message.type === "queue" && message.threadId === threadId) {
        revisions.current.queue += 1
        setQueue({ items: message.items, paused: message.paused })

        return
      }

      if (message.type !== "events" || message.threadId !== threadId) return

      advanceReplay({ type: "receive", records: message.events })
    },
    onOpen: () => {
      setConnection("open")
      void replayThread()
    },
    onClose: (close) => {
      replays.abort()
      historyScope.abort()
      advanceReplay({ type: "disconnect" })
      setReady(false)
      setConnection(close)
    },
  })

  async function replayThread() {
    const signal = replays.restart()
    const before = { ...revisions.current }

    advanceReplay({ type: "begin" })
    setReady(false)

    // Independent reads start together; auxiliary failures cannot discard live events.
    const replay = bot.call<ThreadReplay>("subscribe", [
      { threadId, fromSeq: replayState.current.cursor },
    ])

    async function readTrail() {
      const trail: ChatMessage[] = []
      let afterSeq = 0
      let count = TRAIL_PAGE_SIZE

      while (count === TRAIL_PAGE_SIZE) {
        const page = await bot.call<ChatMessage[]>("messageTrail", [{ threadId, afterSeq }])

        if (signal.aborted) return null

        trail.push(...page)
        count = page.length
        afterSeq = page.at(-1)?.firstSeq ?? afterSeq

        if (count === TRAIL_PAGE_SIZE) {
          const loaded = trail.slice()

          setTrailMessages((current) => (current.length >= loaded.length ? current : loaded))
        }
      }

      return trail
    }

    const auxiliary = Promise.allSettled([
      bot.call<ThreadQueue>("listQueue", [{ threadId }]),
      bot.call<UsageLimit | null>("limitState", [{ threadId }]),
      includeTrail ? readTrail() : Promise.resolve(null),
    ])

    try {
      const result = await replay

      if (signal.aborted) return

      if (result.window) {
        floorTurn.current = result.window.fromTurn
        setPaging(result.window)
      }

      advanceReplay({ type: "succeed", records: result.events, cursor: result.cursor })
      setError(null)
      // The conversation is usable now; a slow outline must not hold it in loading state.
      setReady(true)

      const [queued, limited, trail] = await auxiliary

      if (signal.aborted) return

      if (queued.status === "fulfilled" && revisions.current.queue === before.queue)
        setQueue(queued.value)

      if (limited.status === "fulfilled" && revisions.current.limit === before.limit)
        setLimit(limited.value)

      if (trail.status === "fulfilled" && trail.value) setTrailMessages(trail.value)

      if (
        queued.status === "rejected" ||
        limited.status === "rejected" ||
        trail.status === "rejected"
      ) {
        setError("Chat loaded, but some details could not load. Retry to refresh them.")
      }
    } catch (cause) {
      if (signal.aborted) return

      // Keep the chat live past the missing replay; the next replay reloads the window whole.
      advanceReplay({ type: "fail" })
      setError(describeFailure(cause, "Could not load this chat. Try again.").message)
      setReady(true)
    }
  }

  const replayThreadRef = useRef(replayThread)

  useEffect(() => {
    replayThreadRef.current = replayThread
  })

  // A `?thread=` swap keeps this instance (ChatPage is keyed by bot id), so retire the old
  // thread's work and state and replay the new one from the start. The socket is per bot, so
  // no onOpen fires to do this for us. Declared before the markSeen effect so its reset wins.
  const prevThread = useRef(threadId)

  useEffect(() => {
    if (prevThread.current === threadId) return

    prevThread.current = threadId

    replays.abort()
    historyScope.abort()

    replayState.current = initialThreadReplay()
    floorTurn.current = 0
    loadingPages.current = false
    pageEpoch.current += 1
    setReady(false)
    revisions.current = { queue: 0, limit: 0 }

    setView(EMPTY)
    setError(null)
    setQueue(EMPTY_QUEUE)
    setLimit(null)
    setPaging(EMPTY_WINDOW)
    setLoadingEarlier(false)
    setTrailMessages([])
    setHistoryView(null)

    void replayThreadRef.current()
  }, [threadId, historyScope, replays])

  /**
   * Sends the user's text and any uploaded files (`AttachmentRef`s from `useAttachments`); with
   * `compact`, the chat is compacted before the bot answers. Rejects on failure; the composer
   * (`useMessageDraft`) owns showing it.
   */
  const send = useCallback(
    async (
      text: string,
      attachments: readonly AttachmentRef[] = [],
      clientId: string = crypto.randomUUID(),
      compact = false,
    ) => {
      const input: SendInput = {
        threadId,
        text,
        clientId,
        attachments: [...attachments],
        timezone: browserTimezone(),
      }

      if (compact) input.compact = true

      await bot.call("send", [input])
    },
    [bot, threadId],
  )

  /** Runs one queue or stop action on the bot, reporting a failure like a send. */
  const act = useCallback(
    async (method: "stop" | "steer" | "unqueue" | "resumeQueue" | "dismissLimit", id?: number) => {
      try {
        await bot.call(method, [isUndefined(id) ? { threadId } : { threadId, id }])
      } catch (cause) {
        setError(describeFailure(cause, "That did not work. Try again.").message)
      }
    },
    [bot, threadId],
  )

  /** Folds the turns before the oldest one shown in front of them; one page at a time. */
  const loadEarlier = useCallback(async () => {
    const window = historyView ?? paging

    if (loadingPages.current || !window.hasEarlier || replayState.current.replaying) return

    const epoch = pageEpoch.current

    loadingPages.current = true
    setLoadingEarlier(true)
    const signal = historyScope.signal()

    try {
      const page = await bot.call<HistoryPage>("history", [
        { threadId, beforeTurn: window.fromTurn },
      ])

      if (signal.aborted || epoch !== pageEpoch.current) return

      const older = page.events.reduce(fold, EMPTY)

      if (historyView) {
        setHistoryView((current) =>
          current
            ? {
                ...current,
                fromTurn: page.fromTurn,
                hasEarlier: page.hasEarlier,
                view: prepend(older, current.view),
              }
            : current,
        )
      } else {
        floorTurn.current = page.fromTurn
        setPaging({ fromTurn: page.fromTurn, hasEarlier: page.hasEarlier })
        setView((current) => prepend(older, current))
      }
    } catch (cause) {
      if (!signal.aborted && epoch === pageEpoch.current)
        setError(describeFailure(cause, "Could not load earlier messages. Try again.").message)
    } finally {
      if (epoch === pageEpoch.current) {
        loadingPages.current = false
        setLoadingEarlier(false)
      }
    }
  }, [bot, threadId, paging, historyView, historyScope])

  /** Loads the pages needed to reach an older turn selected from the conversation rail. */
  const loadThrough = useCallback(
    async (turnId: number) => {
      if ((historyView?.view ?? view).messages.some((message) => message.turnId === turnId))
        return true

      if (view.messages.some((message) => message.turnId === turnId)) {
        historyScope.abort()
        setHistoryView(null)

        return true
      }

      if (loadingPages.current || replayState.current.replaying) return false

      const epoch = pageEpoch.current
      const signal = historyScope.signal()

      loadingPages.current = true
      setLoadingEarlier(true)

      try {
        const page = await bot.call<HistoryPage>("history", [{ threadId, beforeTurn: turnId + 1 }])

        if (signal.aborted || epoch !== pageEpoch.current) return false

        if (!page.events.some((record) => record.turnId === turnId)) return false

        setHistoryView({
          view: page.events.reduce(fold, EMPTY),
          fromTurn: page.fromTurn,
          throughTurn: turnId,
          hasEarlier: page.hasEarlier,
        })

        return true
      } catch (cause) {
        if (!signal.aborted && epoch === pageEpoch.current)
          setError(describeFailure(cause, "Could not load earlier messages. Try again.").message)

        return false
      } finally {
        if (epoch === pageEpoch.current) {
          loadingPages.current = false
          setLoadingEarlier(false)
        }
      }
    },
    [bot, threadId, historyView, view, historyScope],
  )

  const loadNewer = useCallback(async () => {
    if (!historyView || loadingPages.current || replayState.current.replaying) return

    const epoch = pageEpoch.current
    const signal = historyScope.signal()

    loadingPages.current = true
    setLoadingEarlier(true)

    try {
      const page = await bot.call<HistoryAfterPage>("historyAfter", [
        { threadId, afterTurn: historyView.throughTurn },
      ])

      if (signal.aborted || epoch !== pageEpoch.current) return

      const liveFrom = floorTurn.current
      const older = page.events
        .filter((record) => record.turnId < liveFrom)
        .reduce(fold, historyView.view)

      if (!page.hasLater || page.throughTurn >= liveFrom) {
        floorTurn.current = historyView.fromTurn
        setPaging({ fromTurn: historyView.fromTurn, hasEarlier: historyView.hasEarlier })
        setView((current) => prepend(older, current))
        setHistoryView(null)
      } else
        setHistoryView((current) =>
          current ? { ...current, view: older, throughTurn: page.throughTurn } : current,
        )
    } catch (cause) {
      if (!signal.aborted && epoch === pageEpoch.current)
        setError(describeFailure(cause, "Could not load newer messages. Try again.").message)
    } finally {
      if (epoch === pageEpoch.current) {
        loadingPages.current = false
        setLoadingEarlier(false)
      }
    }
  }, [bot, threadId, historyView, historyScope])

  const outlineMessages = useMemo(
    () => mergeChatMessages(trailMessages, view.messages),
    [trailMessages, view.messages],
  )

  /** A tool call's whole input and result, for a chip that opens with only previews. */
  const toolDetail = useCallback(
    (call: ToolCallView) =>
      bot.call<ToolCallDetail>("toolCall", [
        { threadId, turnId: call.turnId, callId: call.callId },
      ]),
    [bot, threadId],
  )

  /** One change set's patches (the turn's and the chat's), which replays leave out. */
  const changesPatch = useCallback(
    (seq: number) => bot.call<ChangesPatch>("changesPatch", [{ seq }]),
    [bot],
  )

  /** Puts the bot's folder back to before the first turn from `fromTurnId` on that changed files. */
  const revertFiles = useCallback(
    (fromTurnId: number) => bot.call<RestoreResult>("revertFiles", [{ threadId, fromTurnId }]),
    [bot, threadId],
  )

  /** Undoes the last revert of this chat's folder (the bot's, or its project's). */
  const undoRevertFiles = useCallback(
    () => bot.call<RestoreResult>("undoRevertFiles", [{ threadId }]),
    [bot, threadId],
  )

  const answer = useCallback(
    async (input: AnswerInput) => {
      try {
        await bot.call("answer", [input])
      } catch (cause) {
        setError(describeFailure(cause, "Could not answer. Try again.").message)
      }
    },
    [bot],
  )

  // Reading a finished chat marks it seen, so its replies leave the inbox. While replaying,
  // `view` can still be the previous thread's until the switch effect's reset renders.
  const markRead = useCallback(() => {
    const newest = Math.max(view.messages.at(-1)?.lastSeq ?? 0, replayState.current.cursor)

    if (
      !markSeen ||
      replayState.current.replaying ||
      view.running ||
      newest === 0 ||
      document.visibilityState !== "visible"
    )
      return

    void bot.call("markSeen", [{ threadId, seq: newest }]).catch(() => undefined)
  }, [bot, threadId, view.messages, view.running, markSeen])

  useEffect(markRead, [markRead])
  useEventListener("visibilitychange", markRead, { enabled: markSeen })

  const stop = useCallback(() => act("stop"), [act])

  return {
    ...(historyView?.view ?? view),
    reasoning: view.reasoning,
    context: view.context,
    liveTurnTimes: view.turnTimes,
    error,
    retry: replayThread,
    reconnect: () => pool.reconnect(botId),
    send,
    answer,
    busy: view.running,
    connection,
    hasEarlier: historyView?.hasEarlier ?? paging.hasEarlier,
    loading: !ready || loadingEarlier,
    loadingEarlier,
    loadEarlier,
    loadThrough,
    loadNewer,
    history: historyView !== null,
    cancelHistory: historyScope.abort,
    showLatest: () => {
      historyScope.abort()
      setHistoryView(null)
    },
    trailMessages: outlineMessages,
    toolDetail,
    changesPatch,
    revertFiles,
    undoRevertFiles,
    queue,
    stop,
    steer: (id: number) => act("steer", id),
    unqueue: (id: number) => act("unqueue", id),
    /** Rewrites a queued message that has not started; false (with `error` set) when it had. */
    updateQueued: async (id: number, text: string) => {
      try {
        await bot.call("updateQueued", [{ threadId, id, text }])

        return true
      } catch (cause) {
        setError(describeFailure(cause, "Could not edit the queued message.").message)

        return false
      }
    },
    resumeQueue: () => act("resumeQueue"),
    limit,
    dismissLimit: () => act("dismissLimit"),
    setLimitResume: async (on: boolean) => {
      try {
        await bot.call("setLimitResume", [{ threadId, on }])
      } catch (cause) {
        setError(describeFailure(cause, "That did not work. Try again.").message)
      }
    },
  }
}
