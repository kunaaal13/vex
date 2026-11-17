import type { MessageBoxOptions, MessageBoxReturnValue } from "electron"

interface QuitConfirmation {
  withoutAsking: boolean
  activeTurns: number
  showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>
}

/**
 * Warns before a quit or update restart interrupts local turns; system shutdown may bypass it.
 *
 * Nothing else is worth a question: drafts, settings and the picked icon are stored as they happen,
 * so quitting with no turn running loses nothing and asks nothing. A prompt there would only teach
 * people to dismiss the one that matters.
 */
export async function confirmQuit(options: QuitConfirmation): Promise<boolean> {
  if (options.withoutAsking) return true

  const turns = options.activeTurns

  if (turns === 0) return true

  const answer = await options.showMessageBox({
    type: "warning",
    buttons: ["Quit", "Keep running"],
    defaultId: 1,
    cancelId: 1,
    message: `${turns === 1 ? "A bot is" : `${turns} bots are`} working on this computer.`,
    detail: "Quitting stops their turns. Keep Vex running to let them finish.",
  })

  return answer.response === 0
}
