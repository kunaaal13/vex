import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"

/**
 * How long the app waits on the page for an answer before it stops asking. A page still silent
 * after a minute is not going to answer, and the app then stays running: the question was never
 * answered, and ⌘Q again quits without one.
 */
const QUIT_ANSWER_TIMEOUT_MS = 60_000

/** The page a quit question goes to, and how to notice that it is gone. */
export interface QuitPage {
  /** Brings the window up (from the Dock or a minimized state) so the question is seen. */
  reveal: () => void
  send: (request: DesktopQuitRequest) => void
  /** Calls `listener` when the page goes away; returns a way to stop listening. */
  onGone: (listener: () => void) => () => void
  /** Takes an unanswered question off the page, so it does not answer a quit nobody is waiting on. */
  withdraw: (id: string) => void
}

/** The question the page still owes an answer to, if one is open. */
let pendingRequest: DesktopQuitRequest | null = null
let awaitingAnswer: ((answer: DesktopQuitAnswer, fromPage?: boolean) => void) | null = null

/**
 * The quit question an open query is waiting on, for a page that mounted after it was sent: null
 * when the app is not quitting. The page asks once on mount, so a quit can never land before the
 * dialog that shows it exists.
 */
export function pendingQuit(): DesktopQuitRequest | null {
  return pendingRequest
}

/** Answers the open question with a no, for a window closing while it is up; false when none was. */
export function cancelQuit(): boolean {
  return answerOpenQuestion(false, false)
}

/** Answers the open question with the repeated quit; false when none was open. */
export function confirmQuitAgain(): boolean {
  return answerOpenQuestion(true, false)
}

/**
 * The page's answer to the open quit question, or a no from elsewhere (the window being closed);
 * false when no question was open to answer, or when it names a question already settled.
 */
export function answerQuit(answer: DesktopQuitAnswer): boolean {
  const request = pendingRequest

  if (!request || answer.id !== request.id) return false

  return answerOpenQuestion(answer.quit, true)
}

/**
 * Settles the open question; `fromPage` says whether the page answered it, since a question it did
 * not answer has to be taken off the page.
 */
function answerOpenQuestion(quit: boolean, fromPage: boolean): boolean {
  const request = pendingRequest
  const settle = awaitingAnswer

  if (!request || !settle) return false

  settle({ id: request.id, quit }, fromPage)

  return true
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
    const settle = (answer: DesktopQuitAnswer, fromPage = false) => {
      clearTimeout(timeout)
      stopWatching()
      pendingRequest = null
      awaitingAnswer = null

      // A question the page did not answer has to come off the page, or it stays up with buttons
      // that answer nothing.
      if (!fromPage) page.withdraw(answer.id)

      resolve(answer)
    }

    // A page destroyed mid-question cannot answer it, and the quit it began has to finish.
    const onGone = () => settle({ id: request.id, quit: true })
    // A page that stays silent was never answered, and nobody agreed to interrupt their turns.
    const timeout = setTimeout(
      () => settle({ id: request.id, quit: false }),
      QUIT_ANSWER_TIMEOUT_MS,
    )
    const stopWatching = page.onGone(onGone)

    pendingRequest = request
    awaitingAnswer = settle
    page.send(request)
  })
}
