import type { PlanUsage } from "@vex/core/engines/plan-usage-schema"
import {
  DESKTOP_CHANNELS,
  DesktopBadgeInput,
  DesktopFindInput,
  DesktopNotice,
  DesktopQuitAnswer,
  DesktopTheme,
  DesktopWindowBlur,
  PairDesktopRunnerInput,
} from "@vex/core/protocol/desktop"
import {
  app,
  type BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  nativeTheme,
  shell,
  type WebContents,
} from "electron"
import { z } from "zod"

import type { RunnerHost } from "./local-execution/runner-host"
import { answerQuit, pendingQuit } from "./quit-dialog"
import { asksOnQuit, setAsksOnQuit } from "./quit-prompt"
import type { AppUpdater } from "./updater"
import { isPageUrl, isSafeExternalUrl } from "./window/urls"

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

/** Answers the preload's calls; pushes runner status changes and ready updates to the main window. */
export function registerIpc(options: {
  runner: RunnerHost
  window: () => BrowserWindow | null
  /** Shows a native notification that opens `path` when clicked. */
  notify: (notice: DesktopNotice) => void
  /** Plan usage from this computer's own CLI logins. */
  planUsage: () => Promise<PlanUsage[]>
  /** The downloaded update, and restarting into it. */
  updater: AppUpdater
  /** Sets the glass blur behind the main window (macOS). */
  setWindowBlur: (radius: number) => void
}): void {
  const { runner, updater, window } = options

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
    // Linux exposes only the overridden native theme. Keep the OS theme available for the icon;
    // the page applies its selected appearance independently.
    nativeTheme.themeSource = process.platform === "linux" ? "system" : theme
  })
  handleInput(DESKTOP_CHANNELS.setBadge, DesktopBadgeInput, ({ count }) => {
    app.setBadgeCount(count)
  })
  handleInput(DESKTOP_CHANNELS.setWindowBlur, DesktopWindowBlur, ({ radius }) => {
    options.setWindowBlur(radius)
  })
  handle(DESKTOP_CHANNELS.planUsage, () => options.planUsage())
  handleInput(DESKTOP_CHANNELS.openExternal, z.string(), async (url) => {
    if (!isSafeExternalUrl(url)) return false

    return shell.openExternal(url).then(
      () => true,
      () => false,
    )
  })
  handle(DESKTOP_CHANNELS.pickFolder, async () => {
    const parent = window()
    const ask: OpenDialogOptions = {
      title: "Add a project",
      buttonLabel: "Add project",
      properties: ["openDirectory", "createDirectory"],
    }

    const picked = parent
      ? await dialog.showOpenDialog(parent, ask)
      : await dialog.showOpenDialog(ask)

    return picked.canceled ? null : (picked.filePaths[0] ?? null)
  })
  handleInput(DESKTOP_CHANNELS.notify, DesktopNotice, (notice) => options.notify(notice))
  handle(DESKTOP_CHANNELS.runnerStatus, () => runner.status())
  handleInput(DESKTOP_CHANNELS.runnerPair, PairDesktopRunnerInput, ({ pairToken }) =>
    runner.pair(pairToken),
  )
  handle(DESKTOP_CHANNELS.runnerUnpair, () => runner.unpair())
  handle(DESKTOP_CHANNELS.updateStatus, () => updater.ready())
  handle(DESKTOP_CHANNELS.updateRestart, () => updater.restart())
  handle(DESKTOP_CHANNELS.quitPending, () => pendingQuit())
  handleInput(DESKTOP_CHANNELS.quitAnswer, DesktopQuitAnswer, (answer) => answerQuit(answer))
  handle(DESKTOP_CHANNELS.quitAsks, () => asksOnQuit())
  handleInput(DESKTOP_CHANNELS.quitSetAsks, z.boolean(), (asks) => setAsksOnQuit(asks))

  handle(
    DESKTOP_CHANNELS.accessibility,
    () => process.platform !== "darwin" || app.accessibilitySupportEnabled !== false,
  )
  app.on("accessibility-support-changed", (_event, enabled) => {
    const contents = window()?.webContents

    if (!contents || contents.isDestroyed() || !isPageUrl(contents.getURL())) return

    contents.send(DESKTOP_CHANNELS.accessibilityChanged, enabled)
  })

  // The window can be recreated, so each new webContents gets its result listener on first find.
  const findWatched = new WeakSet<WebContents>()

  /** Pushes `contents`' find results back to its page, once per webContents. */
  const watchFind = (contents: WebContents) => {
    if (findWatched.has(contents)) return

    findWatched.add(contents)
    contents.on("found-in-page", (_event, result) => {
      if (contents.isDestroyed()) return

      contents.send(DESKTOP_CHANNELS.foundInPage, {
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches,
      })
    })
  }

  handleInput(DESKTOP_CHANNELS.find, DesktopFindInput, ({ text, findNext, forward }) => {
    const contents = window()?.webContents

    if (!contents) return

    watchFind(contents)
    contents.findInPage(text, { findNext, forward })
  })
  handle(DESKTOP_CHANNELS.stopFind, () => {
    window()?.webContents.stopFindInPage("clearSelection")
  })

  runner.onStatus((status) => {
    const contents = window()?.webContents

    if (!contents || contents.isDestroyed()) return

    contents.send(DESKTOP_CHANNELS.runnerStatusChanged, status)
  })

  updater.onReady((update) => {
    const contents = window()?.webContents

    if (!contents || contents.isDestroyed()) return

    contents.send(DESKTOP_CHANNELS.updateReady, update)
  })
}
