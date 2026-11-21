import type { AttachmentRef } from "@vex/core/attachments/schema"
import type { RoomMessage, RoomState } from "@vex/core/rooms/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react"

import { useOutlineTrail } from "@/shared/api/outline-trail"
import { connectRoom, type RoomTransport } from "@/shared/api/room-transport"
import type { ConnectionState, SocketClose } from "@/shared/api/socket-close"
import { useAbortable } from "@/shared/hooks/use-abortable"
import { useOnChange } from "@/shared/hooks/use-on-change"

/** Combine older pages and live updates without losing messages that leave the live window. */
function mergeMessages(
  earlier: readonly RoomMessage[],
  later: readonly RoomMessage[],
): RoomMessage[] {
  const byId = new Map(earlier.map((message) => [message.id, message]))

  for (const message of later) byId.set(message.id, message)

  return [...byId.values()].toSorted((a, b) => a.id - b.id)
}

/** How much of a message's text the outline keeps, as the room's `messageTrail` cuts it. */
const PREVIEW_CHARS = 320

/** A message as the outline keeps it: its text cut short, without its views. */
function previewOf(message: RoomMessage): RoomMessage {
  return { ...message, text: message.text.slice(0, PREVIEW_CHARS), views: [] }
}

/** The outline's previews are ordered by id, and a page continues after its last one. */
const idOf = (message: RoomMessage) => message.id

/** Room messages are append-only, and the trail is ordered by id. */
function containsMessage(messages: readonly RoomMessage[], id: number): boolean {
  let low = 0
  let high = messages.length - 1

  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const message = messages[middle]

    if (!message) return false

    if (message.id === id) return true

    if (message.id < id) low = middle + 1
    else high = middle - 1
  }

  return false
}

/**
 * Whether a live window starts past the next id the read outline expects: messages came and left
 * the window while nothing was listening. An outline not read yet has nothing to miss.
 */
function skipsAhead(trail: readonly RoomMessage[], live: readonly RoomMessage[]): boolean {
  const last = trail.at(-1)
  const first = live[0]

  return last !== undefined && first !== undefined && first.id > last.id + 1
}

/**
 * One room, live, with older messages loaded only when the rail needs them. The outline is read
 * once `loadOutline` asks for it, and live updates keep it current after that.
 */
export function useRoom(
  userId: string,
  roomId: number,
  { connect = connectRoom }: { connect?: typeof connectRoom } = {},
) {
  const [state, setState] = useState<RoomState | null>(null)
  const [liveMessages, setLiveMessages] = useState<RoomMessage[]>([])
  const [history, setHistory] = useState<RoomMessage[] | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [trailError, setTrailError] = useState<string | null>(null)
  const [connection, setConnection] = useState<ConnectionState>("open")
  const loading = useRef(false)
  const historyScope = useAbortable()

  const room = useRef<RoomTransport | null>(null)
  const transport = useCallback(() => {
    if (!room.current) throw new Error("The room is disconnected. Try again.")

    return room.current
  }, [])
  const {
    messages: trailMessages,
    complete: trailComplete,
    wanted: outlineWanted,
    load: loadTrail,
    fold: foldTrail,
    stale: staleTrail,
    abort: abortTrail,
    reset: resetTrail,
  } = useOutlineTrail<RoomMessage>({
    read: (afterId) => transport().trail(afterId),
    cursorOf: idOf,
    merge: mergeMessages,
    preview: previewOf,
  })

  /** Reads what the outline is missing; a complete one reads nothing. */
  const refreshTrail = useCallback(async () => {
    const loaded = await loadTrail()

    setTrailError(loaded ? null : "Could not load the room outline")
  }, [loadTrail])

  /** The rail opened: read the room's outline, once. */
  const loadOutline = useCallback(() => void refreshTrail(), [refreshTrail])

  const onStateUpdate = useEffectEvent((next: RoomState) => {
    const pins = next.pinned ?? []

    setState((current) => {
      if (
        current &&
        current.pinned.length === pins.length &&
        current.pinned.every((id, index) => id === pins[index])
      )
        return { ...next, pinned: current.pinned }

      return { ...next, pinned: pins }
    })
    // Messages leave the live window as new ones arrive; a read outline keeps them.
    foldTrail(next.messages.filter((message) => !containsMessage(trailMessages, message.id)))

    // More arrived while the socket was down than the live window holds: the outline missed the
    // ones between, so it reads on from where it stopped.
    if (skipsAhead(trailMessages, next.messages)) {
      staleTrail()
      void refreshTrail()
    }

    setLiveMessages((current) => {
      const offset = current.length - next.messages.length

      if (
        offset >= 0 &&
        next.messages.every((message, index) => current[offset + index]?.id === message.id)
      )
        return current

      const latest = current.at(-1)
      const firstLive = next.messages[0]
      const byId = new Map(current.map((message) => [message.id, message]))
      const incoming = next.messages.map((message) => byId.get(message.id) ?? message)

      if (latest && firstLive && firstLive.id > latest.id) return incoming

      // An explicitly loaded history stays visible; the normal live window stays bounded.
      return current.length > next.messages.length ? mergeMessages(current, incoming) : incoming
    })
  })
  const onOpen = useEffectEvent(() => {
    setConnection("open")

    // A read the last connection cut off continues; a complete outline reads nothing again.
    if (outlineWanted()) void refreshTrail()
  })
  const onClose = useEffectEvent((close: SocketClose) => {
    setConnection(close)
    abortTrail()
    historyScope.abort()
    loading.current = false
    setLoadingEarlier(false)
  })

  useOnChange(`${userId}:${roomId}`, () => {
    setState(null)
    setLiveMessages([])
    setHistory(null)
    setHistoryError(null)
    setTrailError(null)
    setLoadingEarlier(false)
    setConnection("open")
  })

  useEffect(() => {
    loading.current = false

    let active = true
    const socket = connect(`${userId}:${roomId}`, {
      onOpen: () => {
        if (active) onOpen()
      },
      onClose: (close) => {
        if (active) onClose(close)
      },
      onStateUpdate: (next) => {
        if (active) onStateUpdate(next)
      },
    })

    room.current = socket

    return () => {
      active = false
      room.current = null
      resetTrail()
      historyScope.abort()
      socket.close()
    }
  }, [connect, userId, roomId, historyScope, resetTrail])

  /** Posts a message; rejects on failure, which the composer (`useMessageDraft`) shows. */
  const send = useCallback(
    async (
      text: string,
      attachments: readonly AttachmentRef[] = [],
      clientId: string = crypto.randomUUID(),
    ) => {
      await transport().send({ text, clientId, attachments: [...attachments] })
    },
    [transport],
  )

  const setPinned = useCallback(
    async (id: number, pinned: boolean) => {
      await transport().pin({ id, pinned })
    },
    [transport],
  )

  const cancelHistory = useCallback(() => {
    historyScope.abort()
    loading.current = false
    setLoadingEarlier(false)
  }, [historyScope])

  const loadThrough = useCallback(
    async (messageId: number) => {
      cancelHistory()

      if ((history ?? liveMessages).some((message) => message.id === messageId)) return true

      if (liveMessages.some((message) => message.id === messageId)) {
        setHistory(null)

        return true
      }

      const signal = historyScope.signal()

      loading.current = true
      setLoadingEarlier(true)
      setHistoryError(null)

      try {
        const page = await transport().history(messageId + 1)

        if (signal.aborted) return false

        if (!page.some((message) => message.id === messageId)) {
          setHistoryError("Could not find that message")

          return false
        }

        setHistory(page)

        return true
      } catch (cause) {
        if (!signal.aborted) setHistoryError(errorMessage(cause, "Could not load earlier messages"))

        return false
      } finally {
        if (!signal.aborted) {
          loading.current = false
          setLoadingEarlier(false)
        }
      }
    },
    [cancelHistory, history, liveMessages, transport, historyScope],
  )

  const loadAdjacent = useCallback(
    async (direction: "earlier" | "newer") => {
      if (loading.current || (direction === "newer" && !history)) return

      const displayed = history ?? liveMessages
      const edge = direction === "earlier" ? displayed[0] : displayed.at(-1)

      if (!edge) return

      const signal = historyScope.signal()

      loading.current = true
      setLoadingEarlier(true)
      setHistoryError(null)

      try {
        const page = await (direction === "earlier"
          ? transport().history(edge.id)
          : transport().historyAfter(edge.id))

        if (signal.aborted) return

        if (!history) {
          setLiveMessages((current) => mergeMessages(page, current))

          return
        }

        const merged = mergeMessages(history, page)
        const firstLive = liveMessages[0]

        const last = merged.at(-1)

        if (
          direction === "newer" &&
          (!page.length || (firstLive && last && last.id >= firstLive.id))
        ) {
          setLiveMessages((current) => mergeMessages(merged, current))
          setHistory(null)
        } else setHistory(merged)
      } catch (cause) {
        if (!signal.aborted) setHistoryError(errorMessage(cause, "Could not load messages"))
      } finally {
        if (!signal.aborted) {
          loading.current = false
          setLoadingEarlier(false)
        }
      }
    },
    [history, liveMessages, transport, historyScope],
  )

  // The rail's one list: previews of the whole room, with every message held standing in for its
  // preview, whether it is live or on an open history page.
  const outline = useMemo(
    () => mergeMessages(mergeMessages(trailMessages, history ?? []), liveMessages),
    [trailMessages, history, liveMessages],
  )
  const oldest = (history ?? liveMessages)[0]
  // Room ids count up from 1 and messages are never deleted, so until the outline has read the
  // room's first id, 1 stands in for it.
  const firstId = trailComplete ? (trailMessages[0]?.id ?? 1) : 1

  return {
    state,
    messages: history ?? liveMessages,
    /** Every message the conversation rail lists, in id order. */
    outline,
    send,
    loadThrough,
    history: history !== null,
    hasEarlier: !!oldest && oldest.id > firstId,
    loadEarlier: () => loadAdjacent("earlier"),
    loadNewer: () => loadAdjacent("newer"),
    cancelHistory,
    showLatest: () => {
      cancelHistory()
      setHistory(null)
    },
    loadingEarlier,
    historyError,
    trailError,
    retryTrail: refreshTrail,
    loadOutline,
    setPinned,
    /** The room's socket: open, or how it closed (`lost` reconnects on its own). */
    connection,
    /** Reconnects a lost socket now instead of waiting for the next attempt. */
    reconnect: () => room.current?.reconnect(),
  }
}
