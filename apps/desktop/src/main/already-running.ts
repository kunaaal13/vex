import type { MessageBoxOptions, MessageBoxReturnValue } from "electron"

/**
 * What the person is told when the app cannot open because another copy already holds this data
 * folder. The box exists because the alternative was silence: `requestSingleInstanceLock()` answers
 * false for a running copy, a lock it could not take, and a profile another process is using, and
 * the app quit on that false with no window, no dialog and nothing in the log. Someone double
 * clicking the icon saw a launch that did nothing at all, with no way to tell it from a broken app.
 */
export async function announceAlreadyRunning(options: {
  displayName: string
  showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>
}): Promise<void> {
  await options.showMessageBox({
    type: "info",
    buttons: ["OK"],
    message: `${options.displayName} is already running.`,
    detail: "Use the window that is already open, or quit it from its menu, then open this again.",
  })
}
