import type { AttachmentRef } from "@vex/core/attachments/schema"
import { TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
import type { RoomMessage, RoomState } from "@vex/core/rooms/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react"

import { useAbortable } from "@/shared/hooks/use-abortable"
import { useOnChange } from "@/shared/hooks/use-on-change"

import { connectRoom, type RoomTransport } from "./room-transport"

/** Combine older pages and live updates without losing messages that leave the live window. */
function mergeMessages(
  earlier: readonly RoomMessage[],
  later: readonly RoomMessage[],
): RoomMessage[] {
  const byId = new Map(earlier.map((message) => [message.id, message]))

  for (const message of later) byId.set(message.id, message)

  return [...byId.values()].toSorted((a, b) => a.id - b.id)
}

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

/** One room, live, with older messages loaded only when the rail needs them. */
export function useRoom(
  userId: string,
  roomId: number,
  { connect = connectRoom }: { connect?: typeof connectRoom } = {},
) {
  const [state, setState] = useState<RoomState | null>(null)
  const [liveMessages, setLiveMessages] = useState<RoomMessage[]>([])
  const [history, setHistory] = useState<RoomMessage[] | null>(null)
  const [trailMessages, setTrailMessages] = useState<RoomMessage[]>([])
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [trailError, setTrailError] = useState<string | null>(null)
  const loading = useRef(false)
  const scope = useAbortable()
  const historyScope = useAbortable()

  const room = useRef<RoomTransport | null>(null)
  const transport = useCallback(() => {
    if (!room.current) throw new Error("The room is disconnected. Try again.")

    return room.current
  }, [])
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
    setTrailMessages((current) => {
      if (next.messages.every((message) => containsMessage(current, message.id))) return current

      const previews = next.messages.map((message) => ({
        ...message,
        text: message.text.slice(0, 320),
        views: [],
      }))

      return mergeMessages(current, previews)
    })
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
    void refreshTrail()
  })
  const onClose = useEffectEvent(() => {
    scope.abort()
    historyScope.abort()
    loading.current = false
    setLoadingEarlier(false)
  })

  useOnChange(`${userId}:${roomId}`, () => {
    setState(null)
    setLiveMessages([])
    setHistory(null)
    setTrailMessages([])
    setHistoryError(null)
    setTrailError(null)
    setLoadingEarlier(false)
  })

  useEffect(() => {
    loading.current = false

    let active = true
    const connection = connect(`${userId}:${roomId}`, {
      onOpen: () => {
        if (active) onOpen()
      },
      onClose: () => {
        if (active) onClose()
      },
      onStateUpdate: (next) => {
        if (active) onStateUpdate(next)
      },
    })

    room.current = connection

    return () => {
      active = false
      room.current = null
      scope.abort()
      historyScope.abort()
      connection.close()
    }
  }, [connect, userId, roomId, scope, historyScope])

  async function refreshTrail() {
    const signal = scope.restart()

    try {
      const trail: RoomMessage[] = []
      let afterId = 0
      let count = TRAIL_PAGE_SIZE

      while (count === TRAIL_PAGE_SIZE) {
        const page = await transport().trail(afterId)

        if (signal.aborted) return

        trail.push(...page)
        count = page.length
        afterId = page.at(-1)?.id ?? afterId
      }

      setTrailMessages((current) => mergeMessages(trail, current))
      setTrailError(null)
    } catch (cause) {
      if (!signal.aborted) setTrailError(errorMessage(cause, "Could not load the room outline"))
    }
  }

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
  const firstTrail = trailMessages[0]

  return {
    state,
    messages: history ?? liveMessages,
    /** Every message the conversation rail lists, in id order. */
    outline,
    send,
    loadThrough,
    history: history !== null,
    hasEarlier: !!oldest && !!firstTrail && oldest.id > firstTrail.id,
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
    setPinned,
  }
}
