import { useNavigate } from "@tanstack/react-router"
import type { ChatMessage } from "@vex/core/chat/messages"
import { isUndefined } from "@vex/core/utils/guards"
import { type RefObject, useCallback, useEffect, useRef, useState } from "react"

import { MESSAGE_ATTRIBUTE } from "./timeline-view"

/** What a `?at=` jump reads from the chat and asks of it. */
interface PinJumpInput {
  /** The message to scroll to (a pin's seq), from the URL. */
  at: number | undefined
  botId: number
  threadId: number
  scroller: RefObject<HTMLElement | null>
  /** Lets go of the chat's end, so the jump is not pulled back down. */
  release: () => void
  messages: readonly ChatMessage[]
  loading: boolean
  loadingEarlier: boolean
  turnOf: (seq: number) => number | null
  /** The outline lists every message of the chat: a seq it lacks is not in the chat at all. */
  outlineComplete: boolean
  loadOutline: () => void
  loadThrough: (turnId: number) => Promise<boolean>
  cancelHistory: () => void
}

/**
 * Scrolls to the `?at=` message once the chat shows it, loading its turn first when it is outside
 * the window, then drops it from the URL. A turn that will not load is retried once after a pause
 * before `failed` reports it, and so does a pin the complete outline does not list (its message
 * is gone); `retry` tries again.
 */
export function usePinJump({
  at,
  botId,
  threadId,
  scroller,
  release,
  messages,
  loading,
  loadingEarlier,
  turnOf,
  outlineComplete,
  loadOutline,
  loadThrough,
  cancelHistory,
}: PinJumpInput) {
  const navigate = useNavigate()

  const attemptedPin = useRef<number | null>(null)
  const pinRetry = useRef(false)
  const pinTimer = useRef<number | null>(null)
  const [pinAttempt, setPinAttempt] = useState(0)
  const [failedPin, setFailedPin] = useState<number | null>(null)

  useEffect(
    () => () => {
      if (pinTimer.current !== null) window.clearTimeout(pinTimer.current)
    },
    [],
  )

  const clearPinTimer = useCallback(() => {
    if (pinTimer.current !== null) {
      window.clearTimeout(pinTimer.current)
      pinTimer.current = null
    }
  }, [])

  // A pin may point outside the live window; load its turn before clearing the link.
  useEffect(() => {
    if (isUndefined(at)) {
      attemptedPin.current = null
      pinRetry.current = false
      clearPinTimer()

      return
    }

    if (attemptedPin.current !== null && attemptedPin.current !== at) {
      cancelHistory()
      attemptedPin.current = null
      pinRetry.current = false
      clearPinTimer()
    }

    const row = scroller.current?.querySelector(`[${MESSAGE_ATTRIBUTE}="${at}"]`)

    if (row) {
      if (loadingEarlier) cancelHistory()

      attemptedPin.current = null
      pinRetry.current = false
      clearPinTimer()
      release()
      row.scrollIntoView({ block: "center" })

      void navigate({
        to: "/bots/$botId",
        params: { botId },
        search: { thread: threadId },
        replace: true,
      })

      return
    }

    const turnId = turnOf(at)

    // A pin outside the window needs the outline to find its turn; this runs again once it loads.
    if (turnId === null) loadOutline()

    // The whole outline is in and still lacks the pin: its message is not in this chat (`missing`).
    if (turnId === null && outlineComplete && !loading) return

    if (turnId === null || loadingEarlier || (attemptedPin.current === at && !pinRetry.current))
      return

    const retrying = pinRetry.current

    // Replay or paging may still be running; wait for it to settle before concluding the pin
    // is missing. The timer is only a fallback in case no state change re-runs this effect.
    if (retrying && loading) return

    if (retrying) clearPinTimer()

    attemptedPin.current = at
    pinRetry.current = false
    setFailedPin(null)
    release()
    void (async () => {
      const loaded = await loadThrough(turnId)

      clearPinTimer()

      if (loaded || attemptedPin.current !== at) return

      if (retrying) {
        setFailedPin(at)

        return
      }

      pinRetry.current = true
      pinTimer.current = window.setTimeout(() => setPinAttempt((value) => value + 1), 3000)
    })()
  }, [
    at,
    failedPin,
    pinAttempt,
    messages,
    turnOf,
    outlineComplete,
    loadOutline,
    loading,
    loadingEarlier,
    loadThrough,
    clearPinTimer,
    cancelHistory,
    scroller,
    release,
    botId,
    threadId,
    navigate,
  ])

  // The outline lists every message, and none is the pin's.
  const missing = !isUndefined(at) && outlineComplete && !loading && turnOf(at) === null

  return {
    /** The `?at=` message could not be loaded, or is not in the chat at all. */
    failed: missing || (!isUndefined(at) && failedPin === at),
    retry: () => {
      attemptedPin.current = null
      setFailedPin(null)
    },
  }
}
