import { randomUUID } from "node:crypto"

import {
  DesktopQuitRequest,
  type DesktopQuitAnswer,
  type DesktopQuitTurn,
} from "@vex/core/protocol/desktop"

/** The most turns one question lists; the runner sets no limit on how many can run at once. */
const MAX_LISTED_TURNS = 50

interface QuitConfirmation {
  /** A terminal's Ctrl-C or a system shutdown: never asks. */
  withoutAsking: boolean
  /** Restarting into a downloaded update, which never asks while nothing runs. */
  restarting: boolean
  /** The turns the quit would cut off; empty when nothing runs. */
  turns: readonly DesktopQuitTurn[]
  asksOnQuit: () => boolean
  /** Asks in the app's own window; null when there is no page to ask. */
  ask: (request: DesktopQuitRequest) => Promise<DesktopQuitAnswer | null>
}

/**
 * Whether quitting may go ahead now: it warns while turns are running, and asks about an idle quit
 * only when the person still wants to be asked. A window that cannot be asked quits rather than
 * leaving the app running with no way out.
 */
export async function confirmQuit(options: QuitConfirmation): Promise<boolean> {
  if (options.withoutAsking) return true

  const quiet = options.turns.length === 0 && (options.restarting || !options.asksOnQuit())

  if (quiet) return true

  const request = DesktopQuitRequest.parse({
    id: randomUUID(),
    count: options.turns.length,
    turns: options.turns.slice(0, MAX_LISTED_TURNS),
  })

  const answer = await options.ask(request)

  if (!answer) return true

  return answer.quit
}
