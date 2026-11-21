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
import { type ChatMessage, reduce } from "@vex/core/chat/messages"
import { type PlanView, reducePlans } from "@vex/core/chat/plans"
import { type ThreadQueue } from "@vex/core/chat/queue-schema"
import { type SendInput, type StopTurnInput } from "@vex/core/chat/schema"
import { type ChatNote, reduceNotes } from "@vex/core/chat/side-chats"
import { reduceToolCalls, type ToolCallView } from "@vex/core/chat/tool-calls"
import { reduceTurnTimes, type TurnTime } from "@vex/core/chat/turn-times"
import type { RestoreResult } from "@vex/core/engines/events"
import { type UsageLimit } from "@vex/core/engines/limit-schema"
import { type AnswerInput } from "@vex/core/rules/schema"
import { describeFailure } from "@vex/core/utils/failure"
import { isUndefined } from "@vex/core/utils/guards"
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import { useOutlineTrail } from "@/shared/api/outline-trail"
import type { ConnectionState } from "@/shared/api/socket-close"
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
  /**
   * `messages` without the reply still streaming. Its identity holds while only that reply's text
   * grows, so the rows drawn from it are not rebuilt for every delta.
   */
  settled: readonly ChatMessage[]
  /** The assistant reply still streaming in the newest turn: the one thing a delta changes. */
  streaming: ChatMessage | null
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
  /** `turnTimes` without the running turn, whose footer keeps ticking: stable across a delta. */
  finishedTimes: readonly TurnTime[]
  /** What each CLI turn changed in the bot's folder. */
  changes: readonly ChangesView[]
  /** Notes side chats brought back into this chat. */
  notes: readonly ChatNote[]
  /** Turns that moved to a fallback engine, shown as dividers. */
  switches: readonly EngineSwitchView[]
}

const EMPTY: ThreadView = {
  messages: [],
  settled: [],
  streaming: null,
  cards: [],
  toolCalls: [],
  running: false,
  reasoning: "",
  plans: [],
  context: null,
  turnTimes: [],
  finishedTimes: [],
  changes: [],
  notes: [],
  switches: [],
}

const NO_MESSAGES: readonly ChatMessage[] = []
const DETAILS_FAILED = "Chat loaded, but some details could not load. Retry to refresh them."

/** How much of a message's text the outline keeps, as the server's `messageTrail` cuts it. */
const PREVIEW_CHARS = 320

/** A message as the outline keeps it once the projection lets it go. */
function previewOf(message: ChatMessage): ChatMessage {
  if (message.text.length <= PREVIEW_CHARS) return message

  return { ...message, text: message.text.slice(0, PREVIEW_CHARS) }
}

/** The outline's previews are ordered by `firstSeq`, and a page continues after its last one. */
const firstSeqOf = (message: ChatMessage) => message.firstSeq

const EMPTY_QUEUE: ThreadQueue = { items: [], paused: false }
const EMPTY_WINDOW: ThreadWindow = { fromTurn: 0, hasEarlier: false }

/**
 * The fewest turns a trim may leave: a floor against a degenerate cut, not the retention policy.
 * What the projection keeps is set by the scroll layer's margin above the reading position.
 */
export const TRIM_MIN_TURNS = 10

/**
 * How far back a jump pages the live view to reach a turn a trim dropped. A turn further back opens
 * as history instead, so one jump never reloads a whole day of chat.
 */
const RESTORE_TURNS = 100

/** Where a turn a trim dropped began, so a seq inside it finds its turn without the outline. */
interface DroppedTurn {
  turnId: number
  firstSeq: number
}

/** Each dropped turn once, oldest first, from the messages a trim let go. */
function droppedTurns(messages: readonly ChatMessage[]): DroppedTurn[] {
  const turns: DroppedTurn[] = []

  for (const message of messages) {
    if (turns.at(-1)?.turnId !== message.turnId)
      turns.push({ turnId: message.turnId, firstSeq: message.firstSeq })
  }

  return turns
}

/** The dropped turn `seq` falls in: the last one that began at or before it, else null. */
function droppedTurnOf(dropped: readonly DroppedTurn[], seq: number): number | null {
  let lo = 0
  let hi = dropped.length

  while (lo < hi) {
    const center = (lo + hi) >>> 1

    if ((dropped[center]?.firstSeq ?? 0) <= seq) lo = center + 1
    else hi = center
  }

  return dropped[lo - 1]?.turnId ?? null
}

/** The turn a cut at `beforeSeq` keeps first: the oldest turn that still has an event to show. */
export function cutTurnOf(messages: readonly ChatMessage[], beforeSeq: number): number | null {
  const index = messages.findIndex((message) => message.lastSeq >= beforeSeq)

  return index < 0 ? null : (messages[index]?.turnId ?? null)
}

/**
 * The projection without the turns before `turnId`. Every array is turn-aligned and in event
 * order, so dropping a turn's entries from each keeps the same projections for the turns that
 * stay; the reply still streaming is the newest and never dropped.
 */
export function trimView(view: ThreadView, turnId: number): ThreadView {
  const messages = view.messages.filter((message) => message.turnId >= turnId)
  const turnTimes = view.turnTimes.filter((time) => time.turnId >= turnId)

  return {
    ...view,
    messages,
    ...splitStreaming(messages, []),
    cards: view.cards.filter((card) => card.turnId >= turnId),
    toolCalls: view.toolCalls.filter((call) => call.turnId >= turnId),
    plans: view.plans.filter((plan) => plan.turnId >= turnId),
    turnTimes,
    finishedTimes: settleTimes(turnTimes, []),
    changes: view.changes.filter((set) => set.turnId >= turnId),
    notes: view.notes.filter((note) => note.turnId >= turnId),
    switches: view.switches.filter((change) => change.turnId >= turnId),
  }
}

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

/** The events that only grow a reply: they can wait for a transition, and nothing depends on them. */
const STREAM_EVENTS = new Set(["text", "reasoning"])

function fold(view: ThreadView, record: EventRecord): ThreadView {
  const messages = reduce(view.messages, record)
  const turnTimes = reduceTurnTimes(view.turnTimes, record)

  return {
    messages,
    ...splitStreaming(messages, view.settled),
    cards: reduceCards(view.cards, record),
    toolCalls: reduceToolCalls(view.toolCalls, record),
    running: SIDE_EVENTS.has(record.event.type)
      ? view.running
      : record.event.type !== "done" && record.event.type !== "error",
    reasoning: nextReasoning(view.reasoning, record),
    plans: reducePlans(view.plans, record),
    turnTimes,
    finishedTimes: settleTimes(turnTimes, view.finishedTimes),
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
  const messages = [...older.messages, ...view.messages]
  const turnTimes = [...older.turnTimes, ...view.turnTimes]

  return {
    ...view,
    messages,
    ...splitStreaming(messages, []),
    cards: [...older.cards, ...view.cards],
    toolCalls: [...older.toolCalls, ...view.toolCalls],
    plans: [...older.plans, ...view.plans],
    turnTimes,
    finishedTimes: settleTimes(turnTimes, []),
    changes: [...older.changes, ...view.changes],
    notes: [...older.notes, ...view.notes],
    switches: [...older.switches, ...view.switches],
    context: view.context ?? older.context,
  }
}

/**
 * Splits the reply still streaming out of the transcript. Folding a delta either appends a message,
 * closes the newest one or replaces the whole array (a prepend, a reset), so an unchanged length and
 * an unchanged newest settled message mean the settled list stands as it is.
 */
function splitStreaming(messages: readonly ChatMessage[], previous: readonly ChatMessage[]) {
  const last = messages.at(-1)
  const streaming =
    last !== undefined && last.role === "assistant" && last.status === "streaming" ? last : null
  const count = streaming === null ? messages.length : messages.length - 1

  if (previous.length === count && (count === 0 || previous[count - 1] === messages[count - 1]))
    return { settled: previous, streaming }

  return { settled: messages.slice(0, count), streaming }
}

/** The turns whose footer is final: only the newest turn can still be running. */
function settleTimes(times: readonly TurnTime[], previous: readonly TurnTime[]) {
  const newest = times.at(-1)
  const count = newest !== undefined && newest.endedAt === null ? times.length - 1 : times.length

  if (previous.length === count && (count === 0 || previous[count - 1] === times[count - 1]))
    return previous

  return times.slice(0, count)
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
 * `toolDetail` fetches a call's whole input and result. The outline of turns outside the window is
 * read only once `loadOutline` asks for it.
 */
export function useBotThread(
  botId: number,
  threadId: number,
  { markSeen = true }: { markSeen?: boolean } = {},
) {
  const { pool } = useBotAccount()

  const [view, setView] = useState<ThreadView>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [queue, setQueue] = useState<ThreadQueue>(EMPTY_QUEUE)
  const [limit, setLimit] = useState<UsageLimit | null>(null)
  const [paging, setPaging] = useState<ThreadWindow>(EMPTY_WINDOW)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [ready, setReady] = useState(false)
  /** The latest replay failed: the chat may hold nothing because it could not load. */
  const [replayFailed, setReplayFailed] = useState(false)
  const [connection, setConnection] = useState<ConnectionState>("open")
  const [historyView, setHistoryView] = useState<HistoryView | null>(null)
  const replayState = useRef(initialThreadReplay())
  const loadingPages = useRef(false)
  /** Retires in-flight page loads when the thread is swapped under this hook instance. */
  const pageEpoch = useRef(0)

  /** The oldest turn shown; events of older turns (a late answer to an old card) are skipped. */
  const floorTurn = useRef(0)
  /** `paging.hasEarlier` as of the latest move, for reads that run before the next render. */
  const earlier = useRef(false)
  /** The turns trims dropped below the floor, oldest first; a page that reloads them clears them. */
  const dropped = useRef<DroppedTurn[]>([])

  const movePaging = useCallback((next: ThreadWindow) => {
    earlier.current = next.hasEarlier
    setPaging(next)
  }, [])

  /** The model owns replay bookkeeping; React owns the event projections it releases. */
  const advanceReplay = useCallback((action: ThreadReplayAction) => {
    const next = transitionThreadReplay(replayState.current, action, floorTurn.current)

    replayState.current = next.state

    if (next.resetView) {
      floorTurn.current = 0
      dropped.current = []
      setView(EMPTY)
    }

    const fresh = next.records

    if (fresh.length === 0) return

    const write = () => {
      setView((current) => fresh.reduce(fold, current))
      setHistoryView((current) => {
        if (!current) return current

        const inWindow = fresh.filter(
          (record) => record.turnId >= current.fromTurn && record.turnId <= current.throughTurn,
        )

        return inWindow.length ? { ...current, view: inWindow.reduce(fold, current.view) } : current
      })
    }

    if (fresh.every((record) => STREAM_EVENTS.has(record.event.type))) startTransition(write)
    else write()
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
      abortTrail()
      advanceReplay({ type: "disconnect" })
      setReady(false)
      setConnection(close)
    },
  })

  const {
    messages: trailMessages,
    complete: outlineRead,
    wanted: outlineWanted,
    want: wantOutline,
    load: loadTrail,
    fold: foldTrail,
    stale: staleTrail,
    abort: abortTrail,
    reset: resetTrail,
  } = useOutlineTrail<ChatMessage>({
    read: (afterSeq) => bot.call<ChatMessage[]>("messageTrail", [{ threadId, afterSeq }]),
    cursorOf: firstSeqOf,
    merge: mergeChatMessages,
    preview: previewOf,
  })

  /**
   * Reads what the outline is missing, once something wants it and the chat runs past the window:
   * while every turn is held, the outline lists them without a read.
   */
  const readOutline = useCallback(async () => {
    if (!outlineWanted() || replayState.current.replaying || !earlier.current) return

    const loaded = await loadTrail()

    if (!loaded) setError(DETAILS_FAILED)
  }, [outlineWanted, loadTrail])

  /** The rail opened, or a jump needs a turn's place: read the outline, once. */
  const loadOutline = useCallback(() => {
    wantOutline()
    void readOutline()
  }, [wantOutline, readOutline])

  async function replayThread() {
    const signal = replays.restart()
    const before = { ...revisions.current }

    // A replay after a failed one reloads the window whole, which can skip past the outline's end.
    if (replayState.current.gap) staleTrail()

    advanceReplay({ type: "begin" })
    setReady(false)

    // Independent reads start together; auxiliary failures cannot discard live events.
    const replay = bot.call<ThreadReplay>("subscribe", [
      { threadId, fromSeq: replayState.current.cursor },
    ])

    // Each read lands as soon as it answers, so a slow one cannot hold back the other. Resolves
    // whether the read loaded.
    async function applyWhenLoaded<T>(read: Promise<T>, apply: (value: T) => void) {
      try {
        const value = await read

        if (!signal.aborted) apply(value)

        return true
      } catch {
        return false
      }
    }

    const auxiliary = Promise.all([
      applyWhenLoaded(bot.call<ThreadQueue>("listQueue", [{ threadId }]), (queued) => {
        if (revisions.current.queue === before.queue) setQueue(queued)
      }),
      applyWhenLoaded(bot.call<UsageLimit | null>("limitState", [{ threadId }]), (limited) => {
        if (revisions.current.limit === before.limit) setLimit(limited)
      }),
    ])

    try {
      const result = await replay

      if (signal.aborted) return

      if (result.window) {
        floorTurn.current = result.window.fromTurn
        movePaging(result.window)
      }

      advanceReplay({ type: "succeed", records: result.events, cursor: result.cursor })
      setError(null)
      setReplayFailed(false)
      // The conversation is usable now; auxiliary reads and the outline land on their own.
      setReady(true)
      void readOutline()

      const loaded = await auxiliary

      if (signal.aborted) return

      if (loaded.includes(false)) setError(DETAILS_FAILED)
    } catch (cause) {
      if (signal.aborted) return

      // Keep the chat live past the missing replay; the next replay reloads the window whole.
      advanceReplay({ type: "fail" })
      setError(describeFailure(cause, "Could not load this chat.").message)
      setReplayFailed(true)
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
    resetTrail()

    replayState.current = initialThreadReplay()
    floorTurn.current = 0
    earlier.current = false
    dropped.current = []
    loadingPages.current = false
    pageEpoch.current += 1
    setReady(false)
    revisions.current = { queue: 0, limit: 0 }

    setView(EMPTY)
    setError(null)
    setReplayFailed(false)
    setQueue(EMPTY_QUEUE)
    setLimit(null)
    setPaging(EMPTY_WINDOW)
    setLoadingEarlier(false)
    setHistoryView(null)

    void replayThreadRef.current()
  }, [threadId, historyScope, replays, resetTrail])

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

  /**
   * Runs one queue action on the bot, reporting a failure like a send. Resolves true once
   * the bot applied it, so a caller can confirm (or offer Undo) only after it really happened.
   */
  const act = useCallback(
    async (
      method: "steer" | "unqueue" | "discardHeldSteer" | "resumeQueue" | "dismissLimit",
      id?: number,
    ) => {
      try {
        await bot.call(method, [isUndefined(id) ? { threadId } : { threadId, id }])

        return true
      } catch (cause) {
        setError(describeFailure(cause, "That did not work. Try again.").message)

        return false
      }
    },
    [bot, threadId],
  )

  /** Puts an older page in front of the live view and moves the floor down to it. */
  const prependPage = useCallback(
    (page: HistoryPage) => {
      const older = page.events.reduce(fold, EMPTY)

      floorTurn.current = page.fromTurn
      dropped.current = dropped.current.filter((turn) => turn.turnId < page.fromTurn)
      movePaging({ fromTurn: page.fromTurn, hasEarlier: page.hasEarlier })
      setView((current) => prepend(older, current))
    },
    [movePaging],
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

      if (historyView) {
        const older = page.events.reduce(fold, EMPTY)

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
      } else prependPage(page)
    } catch (cause) {
      if (!signal.aborted && epoch === pageEpoch.current)
        setError(describeFailure(cause, "Could not load earlier messages. Try again.").message)
    } finally {
      if (epoch === pageEpoch.current) {
        loadingPages.current = false
        setLoadingEarlier(false)
      }
    }
  }, [bot, threadId, paging, historyView, historyScope, prependPage])

  /**
   * Pages the live view back until it holds `turnId`, a turn a trim dropped: the reader lands on it
   * with the live turns still below, as before the trim. Leaves any history page.
   */
  const restoreThrough = useCallback(
    async (turnId: number) => {
      historyScope.abort()
      setHistoryView(null)

      const epoch = pageEpoch.current
      const signal = historyScope.signal()

      loadingPages.current = true
      setLoadingEarlier(true)

      try {
        while (floorTurn.current > turnId) {
          const beforeTurn = floorTurn.current
          const page = await bot.call<HistoryPage>("history", [{ threadId, beforeTurn }])

          if (signal.aborted || epoch !== pageEpoch.current) return false

          // A page that cannot move the floor would page forever.
          if (page.fromTurn >= beforeTurn) break

          prependPage(page)
        }

        return floorTurn.current <= turnId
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
    [bot, threadId, historyScope, prependPage],
  )

  /**
   * Loads the pages needed to reach an older turn selected from the conversation rail or a pin. A
   * turn a trim dropped close by pages the live view back to it; any other opens as history.
   */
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

      const oldestDropped = dropped.current[0]?.turnId

      if (
        !isUndefined(oldestDropped) &&
        turnId >= oldestDropped &&
        floorTurn.current - turnId <= RESTORE_TURNS
      )
        return restoreThrough(turnId)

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
    [bot, threadId, historyView, view, historyScope, restoreThrough],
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
        dropped.current = dropped.current.filter((turn) => turn.turnId < historyView.fromTurn)
        movePaging({ fromTurn: historyView.fromTurn, hasEarlier: historyView.hasEarlier })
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
  }, [bot, threadId, historyView, historyScope, movePaging])

  /**
   * Drops every turn older than the row at `beforeSeq` from the projection. The scroll layer asks
   * only while the reader is screens below that row, so nothing they can see leaves; paging is
   * moved to the cut, so "Load earlier" reads the dropped turns back from the server.
   */
  const trim = useCallback(
    (beforeSeq: number) => {
      if (historyView !== null || loadingPages.current || replayState.current.replaying) return

      const cut = cutTurnOf(view.messages, beforeSeq)

      if (cut === null || cut <= floorTurn.current) return

      // Leave a floor to the chat's recent work, and never strand a card the reader can answer.
      if (view.turnTimes.filter((time) => time.turnId >= cut).length < TRIM_MIN_TURNS) return

      if (view.cards.some((card) => card.state === "open" && card.turnId < cut)) return

      const leaving = view.messages.filter((message) => message.turnId < cut)

      floorTurn.current = cut
      dropped.current = [...dropped.current, ...droppedTurns(leaving)]
      // A wanted outline keeps the dropped turns, so it never reads them again.
      foldTrail(leaving)
      setView((latest) => trimView(latest, cut))
      earlier.current = true
      setPaging((window) => (window.fromTurn >= cut ? window : { fromTurn: cut, hasEarlier: true }))
      void readOutline()
    },
    [historyView, view, foldTrail, readOutline],
  )

  const historyMessages = historyView?.view.messages ?? NO_MESSAGES

  // The rail's one list: previews of the whole chat, with every message held standing in for its
  // preview, whether it is live or on an open history page.
  const outline = useMemo(
    () => mergeChatMessages(mergeChatMessages(trailMessages, historyMessages), view.messages),
    [trailMessages, historyMessages, view.messages],
  )

  /**
   * The turn of the message that starts at `seq` (a pin, a mark): from what the outline lists,
   * else from the turns a trim dropped; null when neither knows it yet.
   */
  const turnOf = useCallback(
    (seq: number) => {
      const listed = outline.find((message) => message.firstSeq === seq)

      if (listed) return listed.turnId

      const floorSeq = view.messages[0]?.firstSeq

      return isUndefined(floorSeq) || seq < floorSeq ? droppedTurnOf(dropped.current, seq) : null
    },
    [outline, view.messages],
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

  const latest = view.turnTimes.at(-1)
  const liveTurnId = latest?.endedAt === null ? latest.turnId : undefined

  const stop = useCallback(
    async (cardTurnId?: number) => {
      if (prevThread.current !== threadId) return

      const turnId = cardTurnId ?? liveTurnId

      if (turnId === undefined) return

      const epoch = pageEpoch.current
      const input: StopTurnInput = { threadId, turnId }

      try {
        const accepted = await bot.call<boolean>("stopDisplayedTurn", [input])

        if (!accepted && pageEpoch.current === epoch)
          setError("That turn is no longer active. Vex did not stop another turn.")
      } catch (cause) {
        // Do not retry or fall back to the legacy unscoped Stop.
        if (pageEpoch.current === epoch)
          setError(
            cause instanceof Error && cause.message === "Method stopDisplayedTurn does not exist"
              ? "The server must be updated before Vex can stop this turn safely."
              : "Vex could not confirm the stop request. Check the chat before trying again.",
          )
      }
    },
    [bot, threadId, liveTurnId],
  )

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
    /** The first replay of this connection has not answered yet. */
    replaying: !ready,
    /** The latest replay failed; `retry` replays again. */
    replayFailed,
    /** The outline lists every message of the chat, so a seq it lacks is not in the chat. */
    outlineComplete: ready && (outlineRead || !paging.hasEarlier),
    loadingEarlier,
    loadEarlier,
    loadThrough,
    loadNewer,
    trim,
    history: historyView !== null,
    cancelHistory: historyScope.abort,
    showLatest: () => {
      historyScope.abort()
      setHistoryView(null)
    },
    /** Every message the conversation rail lists, in order; see `outline` above. */
    outline,
    loadOutline,
    turnOf,
    toolDetail,
    changesPatch,
    revertFiles,
    undoRevertFiles,
    queue,
    stop,
    steer: (id: number) => act("steer", id),
    /** Removes a queued message; false (with `error` set) when the bot could not. */
    unqueue: (id: number) => act("unqueue", id),
    discardHeldSteer: (id: number) => act("discardHeldSteer", id),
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

/** One live bot thread, as `useBotThread` returns it. */
export type BotThread = ReturnType<typeof useBotThread>
