import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"
import { useCallback, useEffect, useRef, useState } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/** The app's open quit question: idle, waiting on the person, or quitting already. */
export type DesktopQuitState =
  | { phase: "idle" }
  | { phase: "asking"; request: DesktopQuitRequest }
  | { phase: "quitting"; request: DesktopQuitRequest }

/**
 * The desktop app's open quit question and `answer` to settle it. A quit keeps the question up
 * until the app goes, so the window never sits blank while its runner shuts down. Nothing shows
 * in a browser, which has no app to quit.
 */
export function useDesktopQuit(): {
  state: DesktopQuitState
  answer: (answer: DesktopQuitAnswer) => void
} {
  const [state, setState] = useState<DesktopQuitState>({ phase: "idle" })

  /** The question on screen, so an answer knows which one it settles. */
  const open = useRef<DesktopQuitRequest | null>(null)
  /** The last question settled, so its own late delivery cannot bring it back. */
  const settled = useRef<string | null>(null)

  useEffect(() => {
    const quit = desktopBridge()?.quit

    if (!quit) return

    /** Takes a question the app sent, or one that was already waiting when the page mounted. */
    const take = (request: DesktopQuitRequest | null) => {
      if (!request || request.id === settled.current) return

      open.current = request
      setState((current) => (current.phase === "idle" ? { phase: "asking", request } : current))
    }

    // A question sent while the page was still loading is picked up here, so no quit is missed.
    void quit.pending().then(take, () => {})

    return quit.onRequest(take)
  }, [])

  const answer = useCallback((next: DesktopQuitAnswer) => {
    const request = open.current

    if (!request) return

    open.current = null
    settled.current = request.id

    setState(next.quit ? { phase: "quitting", request } : { phase: "idle" })

    void desktopBridge()?.quit.answer(next)
  }, [])

  return { state, answer }
}
