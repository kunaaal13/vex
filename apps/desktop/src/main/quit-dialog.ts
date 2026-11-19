import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"

/**
 * How long the app waits on the page for an answer before quitting on its own. A page still silent
 * after a minute is not going to answer, and leaving the app running with a dialog nobody can see
 * would be worse than the quit it was asked about.
 */
const QUIT_ANSWER_TIMEOUT_MS = 60_000

/** The page a quit question goes to, and how to notice that it is gone. */
export interface QuitPage {
  /** Brings the window up (from the Dock or a minimized state) so the question is seen. */
  reveal: () => void
  send: (request: DesktopQuitRequest) => void
  /** Calls `listener` when the page goes away; returns a way to stop listening. */
  onGone: (listener: () => void) => () => void
}

/** The question the page still owes an answer to, if one is open. */
let pendingRequest: DesktopQuitRequest | null = null
let awaitingAnswer: ((answer: DesktopQuitAnswer) => void) | null = null

/**
 * The quit question an open query is waiting on, for a page that mounted after it was sent: null
 * when the app is not quitting. The page asks once on mount, so a quit can never land before the
 * dialog that shows it exists.
 */
export function pendingQuit(): DesktopQuitRequest | null {
  return pendingRequest
}

/** The page's answer to the open quit question; ignored when no question is open. */
export function answerQuit(answer: DesktopQuitAnswer): void {
  awaitingAnswer?.(answer)
}

/**
 * Asks the page to confirm quitting, in the app's own dialog, and resolves its answer. A null page
 * (no window, or one still loading) resolves to null: a quit is never held open by a window that
 * cannot show the question.
 */
export function askQuit(
  page: QuitPage | null,
  request: DesktopQuitRequest,
): Promise<DesktopQuitAnswer | null> {
  if (!page) return Promise.resolve(null)

  page.reveal()

  return new Promise((resolve) => {
    const settle = (answer: DesktopQuitAnswer) => {
      clearTimeout(timeout)
      stopWatching()
      pendingRequest = null
      awaitingAnswer = null
      resolve(answer)
    }

    // A page that goes away mid-question cannot answer it, and the quit it began has to finish.
    const onGone = () => settle({ quit: true })
    const timeout = setTimeout(onGone, QUIT_ANSWER_TIMEOUT_MS)
    const stopWatching = page.onGone(onGone)

    pendingRequest = request
    awaitingAnswer = settle
    page.send(request)
  })
}
