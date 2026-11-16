import { TRAIL_PAGE_SIZE } from "@vex/chat/messages"
import type { AttachmentRef } from "@vex/protocol/attachments"
import type { RoomMessage, RoomState } from "@vex/protocol/rooms"
import { errorMessage } from "@vex/shared/errors"
import { useAgent } from "agents/react"
import { useCallback, useMemo, useRef, useState } from "react"

import { useAbortable } from "@/shared/hooks/use-abortable"
import { agentSocketTarget } from "@/shared/lib/desktop"

/** Combine older pages and live updates without losing messages that leave the live window. */
function mergeMessages(
  earlier: readonly RoomMessage[],
  later: readonly RoomMessage[],
): RoomMessage[] {
  const byId = new Map(earlier.map((message) => [message.id, message]))

  for (const message of later) byId.set(message.id, message)

  return [...byId.values()].toSorted((a, b) => a.id - b.id)
}

/** One room, live, with older messages loaded only when the rail needs them. */
export function useRoom(userId: string, roomId: number) {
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

  const room = useAgent<RoomState>({
    ...agentSocketTarget(),
    agent: "room-agent",
    name: `${userId}:${roomId}`,
    onStateUpdate: (next) => {
      setState(next)
      setLiveMessages((current) => {
        const latest = current.at(-1)
        const firstLive = next.messages[0]

        if (latest && firstLive && firstLive.id > latest.id) return next.messages

        return mergeMessages(current, next.messages)
      })
    },
    onOpen: () => {
      void refreshTrail()
    },
    onClose: () => {
      scope.abort()
      historyScope.abort()
    },
  })

  async function refreshTrail() {
    const signal = scope.restart()

    try {
      const trail: RoomMessage[] = []
      let afterId = 0
      let count = TRAIL_PAGE_SIZE

      while (count === TRAIL_PAGE_SIZE) {
        const page = await room.call<RoomMessage[]>("messageTrail", [{ afterId }])

        if (signal.aborted) return

        trail.push(...page)
        count = page.length
        afterId = page.at(-1)?.id ?? afterId
      }

      setTrailMessages(trail)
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
      await room.call("send", [{ text, clientId, attachments }])
    },
    [room],
  )

  const setPinned = useCallback(
    async (id: number, pinned: boolean) => {
      await room.call("pinMessage", [{ id, pinned }])
    },
    [room],
  )

  const loadThrough = useCallback(
    async (messageId: number) => {
      if ((history ?? liveMessages).some((message) => message.id === messageId)) return true

      if (liveMessages.some((message) => message.id === messageId)) {
        historyScope.abort()
        setHistory(null)

        return true
      }

      if (loading.current) return false

      const signal = historyScope.signal()

      loading.current = true
      setLoadingEarlier(true)
      setHistoryError(null)

      try {
        const page = await room.call<RoomMessage[]>("history", [{ beforeId: messageId + 1 }])

        if (signal.aborted || !page.some((message) => message.id === messageId)) return false

        setHistory(page)

        return true
      } catch (cause) {
        if (!signal.aborted) setHistoryError(errorMessage(cause, "Could not load earlier messages"))

        return false
      } finally {
        loading.current = false
        setLoadingEarlier(false)
      }
    },
    [history, liveMessages, room, historyScope],
  )

  const loadAdjacent = useCallback(
    async (direction: "earlier" | "newer") => {
      if (!history || loading.current) return

      const edge = direction === "earlier" ? history[0] : history.at(-1)

      if (!edge) return

      const signal = historyScope.signal()

      loading.current = true
      setLoadingEarlier(true)
      setHistoryError(null)

      try {
        const page = await room.call<RoomMessage[]>(
          direction === "earlier" ? "history" : "historyAfter",
          [direction === "earlier" ? { beforeId: edge.id } : { afterId: edge.id }],
        )

        if (signal.aborted) return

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
        loading.current = false
        setLoadingEarlier(false)
      }
    },
    [history, liveMessages, room, historyScope],
  )

  const outline = useMemo(
    () => mergeMessages(trailMessages, liveMessages),
    [trailMessages, liveMessages],
  )

  return {
    state,
    messages: history ?? liveMessages,
    trailMessages: outline,
    send,
    loadThrough,
    history: history !== null,
    hasEarlier: !!history?.[0] && !!trailMessages[0] && history[0].id > trailMessages[0].id,
    loadEarlier: () => loadAdjacent("earlier"),
    loadNewer: () => loadAdjacent("newer"),
    showLatest: () => {
      historyScope.abort()
      setHistory(null)
    },
    loadingEarlier,
    historyError,
    trailError,
    retryTrail: refreshTrail,
    setPinned,
  }
}
