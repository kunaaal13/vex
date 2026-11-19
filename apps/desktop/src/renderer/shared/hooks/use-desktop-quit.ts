import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"
import { useCallback, useEffect, useRef, useState } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/** The app's open quit question: idle, waiting on the person, or quitting already. */
export type DesktopQuitState =
  | { phase: "idle" }
  | { phase: "asking"; turns: DesktopQuitRequest["turns"] }
  | { phase: "quitting"; turns: DesktopQuitRequest["turns"] }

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
  const answered = useRef(false)

  useEffect(() => {
    const quit = desktopBridge()?.quit

    if (!quit) return

    /** Takes a question the app sent, or one that was already waiting when the page mounted. */
    const take = (request: DesktopQuitRequest | null) => {
      if (!request) return

      answered.current = false
      setState((current) =>
        current.phase === "idle" ? { phase: "asking", turns: request.turns } : current,
      )
    }

    // A question sent while the page was still loading is picked up here, so no quit is missed.
    void quit.pending().then(take, () => {})

    return quit.onRequest(take)
  }, [])

  const answer = useCallback((next: DesktopQuitAnswer) => {
    if (answered.current) return

    answered.current = true

    setState((current) => {
      if (current.phase !== "asking") return current

      if (!next.quit) return { phase: "idle" }

      return { phase: "quitting", turns: current.turns }
    })

    void desktopBridge()?.quit.answer(next)
  }, [])

  return { state, answer }
}
