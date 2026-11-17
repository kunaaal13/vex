import type { MessageBoxOptions, MessageBoxReturnValue } from "electron"

interface QuitConfirmation {
  withoutAsking: boolean
  restarting: boolean
  activeTurns: number
  displayName: string
  asksOnQuit: () => boolean
  stopAskingOnQuit: () => void
  showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>
}

/** Warns before quit or update restart interrupts local turns; system shutdown may bypass it. */
export async function confirmQuit(options: QuitConfirmation): Promise<boolean> {
  if (options.withoutAsking) return true

  const turns = options.activeTurns

  if (turns === 0) {
    if (options.restarting || !options.asksOnQuit()) return true

    const answer = await options.showMessageBox({
      type: "question",
      buttons: ["Quit", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      message: `Quit ${options.displayName}?`,
      detail:
        "Your bots stop running on this computer and you won't get notifications until you open Vex again.",
      checkboxLabel: "Don't ask again",
    })

    if (answer.response === 0 && answer.checkboxChecked) options.stopAskingOnQuit()

    return answer.response === 0
  }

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
