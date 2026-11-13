import {
  DESKTOP_CHANNELS,
  DesktopBadgeInput,
  DesktopNotice,
  DesktopTheme,
  PairDesktopRunnerInput,
} from "@kriyabot/protocol/desktop"
import type { PlanUsage } from "@kriyabot/protocol/plan-usage"
import { app, type BrowserWindow, ipcMain, type IpcMainInvokeEvent, nativeTheme } from "electron"
import type { z } from "zod"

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

  /** Registers a handler that takes no input and refuses untrusted senders. */
  const handle = <Output>(channel: string, run: () => Promise<Output> | Output) => {
    ipcMain.handle(channel, (event) => {
      if (!trustedSender(event, window)) throw new Error("Not allowed")

      return run()
    })
  }

  /** Registers a handler that refuses untrusted senders before parsing its input with `schema`. */
  const handleInput = <Input, Output>(
    channel: string,
    schema: z.ZodType<Input>,
    run: (input: Input) => Promise<Output> | Output,
  ) => {
    ipcMain.handle(channel, (event, input: unknown) => {
      if (!trustedSender(event, window)) throw new Error("Not allowed")

      return run(schema.parse(input))
    })
  }

  handleInput(DESKTOP_CHANNELS.setTheme, DesktopTheme, (theme) => {
    nativeTheme.themeSource = theme
  })
  handleInput(DESKTOP_CHANNELS.setBadge, DesktopBadgeInput, ({ count }) => {
    app.setBadgeCount(count)
  })
  handle(DESKTOP_CHANNELS.planUsage, () => options.planUsage())
  handleInput(DESKTOP_CHANNELS.notify, DesktopNotice, (notice) => options.notify(notice))
  handle(DESKTOP_CHANNELS.runnerStatus, () => runner.status())
  handleInput(DESKTOP_CHANNELS.runnerPair, PairDesktopRunnerInput, ({ pairToken }) =>
    runner.pair(pairToken),
  )
  handle(DESKTOP_CHANNELS.runnerUnpair, () => runner.unpair())

  runner.onStatus((status) => {
    const contents = window()?.webContents

    if (!contents || contents.isDestroyed()) return

    contents.send(DESKTOP_CHANNELS.runnerStatusChanged, status)
  })
}
