import {
  DESKTOP_CHANNELS,
  DesktopBadgeInput,
  DesktopNotice,
  DesktopTheme,
  PairDesktopRunnerInput,
} from "@kriyabot/protocol/desktop"
import type { PlanUsage } from "@kriyabot/protocol/plan-usage"
import { app, type BrowserWindow, ipcMain, type IpcMainInvokeEvent, nativeTheme } from "electron"

import type { RunnerHost } from "./runner-host"
import { isPageUrl } from "./urls"

/**
 * Whether a call came from the main window's top frame while it shows the app's own page.
 * Child windows, iframes (bot-rendered views) and any other page get nothing.
 */
function trustedSender(event: IpcMainInvokeEvent, window: () => BrowserWindow | null): boolean {
  const main = window()
  const frame = event.senderFrame

  if (!main || !frame) return false

  const sameWindow = event.sender.id === main.webContents.id
  const topFrame = frame === main.webContents.mainFrame

  return sameWindow && topFrame && isPageUrl(frame.url)
}

/** Answers the preload's calls, and pushes runner status changes to the main window. */
export function registerIpc(options: {
  runner: RunnerHost
  window: () => BrowserWindow | null
  /** Shows a native notification that opens `path` when clicked. */
  notify: (notice: DesktopNotice) => void
  /** Plan usage from this computer's own CLI logins. */
  planUsage: () => Promise<PlanUsage[]>
}): void {
  const { runner, window } = options

  /** Registers a handler that refuses untrusted senders before parsing anything. */
  const handle = <T>(channel: string, run: (input: unknown) => Promise<T> | T) => {
    ipcMain.handle(channel, (event, input: unknown) => {
      if (!trustedSender(event, window)) throw new Error("Not allowed")

      return run(input)
    })
  }

  handle(DESKTOP_CHANNELS.setTheme, (input) => {
    nativeTheme.themeSource = DesktopTheme.parse(input)
  })
  handle(DESKTOP_CHANNELS.setBadge, (input) => {
    app.setBadgeCount(DesktopBadgeInput.parse(input).count)
  })
  handle(DESKTOP_CHANNELS.planUsage, () => options.planUsage())
  handle(DESKTOP_CHANNELS.notify, (input) => options.notify(DesktopNotice.parse(input)))
  handle(DESKTOP_CHANNELS.runnerStatus, () => runner.status())
  handle(DESKTOP_CHANNELS.runnerPair, (input) =>
    runner.pair(PairDesktopRunnerInput.parse(input).pairToken),
  )
  handle(DESKTOP_CHANNELS.runnerUnpair, () => runner.unpair())

  runner.onStatus((status) => {
    const contents = window()?.webContents

    if (!contents || contents.isDestroyed()) return

    contents.send(DESKTOP_CHANNELS.runnerStatusChanged, status)
  })
}
