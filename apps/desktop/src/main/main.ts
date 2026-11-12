/**
 * Kriyabot's desktop app: the web app in a hardened window, plus this computer's runner, so bots
 * set to "Runs on: <this computer>" take turns here with its own Codex and Claude Code logins.
 */
import { homedir } from "node:os"
import { join } from "node:path"

import type { AdapterLauncher } from "@kriyabot/runner/adapter"
import { findAdapterScript } from "@kriyabot/runner/adapter"
import { app, type BrowserWindow, dialog } from "electron"

import { createAppLog } from "./app-log"
import { setAppMenu } from "./app-menu"
import { registerIpc } from "./ipc"
import { RunnerHost } from "./runner-host"
import { loadShellEnvironment } from "./shell-env"
import { createTray } from "./tray"
import { startUpdater } from "./updater"
import { resolveAppUrl } from "./urls"
import { createMainWindow, restrictPermissions } from "./window"

/** The folder bots work in, shared with the CLI runner's default. */
const WORKSPACE_ROOT = join(homedir(), "kriyabot-workspace")

// Development keeps its own data folder, so its pairing never replaces the installed app's.
app.setName(app.isPackaged ? "Kriyabot" : "Kriyabot Dev")
app.setPath("userData", join(app.getPath("appData"), app.getName()))

const log = createAppLog()

const appUrl = resolveAppUrl({
  argv: process.argv,
  env: process.env["KRIYABOT_URL"],
  // Replaced with the production origin by `scripts/build.ts`; unset in development.
  baked: process.env.KRIYABOT_BAKED_URL,
})

/**
 * Starts each adapter's script with this app's own binary acting as Node, so no Node install is
 * needed. Packaged, the adapters live in `Resources/runtime`; in development, beside this app.
 */
const launchAdapter: AdapterLauncher = (engine) => {
  const from = app.isPackaged ? join(process.resourcesPath, "runtime") : app.getAppPath()
  const script = findAdapterScript(engine, from)

  return script
    ? { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: "1" } }
    : null
}

let mainWindow: BrowserWindow | null = null
let quitPhase: "running" | "stopping" | "done" = "running"

const runner = new RunnerHost({
  appUrl,
  root: WORKSPACE_ROOT,
  version: `desktop ${app.getVersion()}`,
  launch: launchAdapter,
  log,
  // The runner only works while the app runs, so pairing turns on opening at login.
  onPaired: () => {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true })
  },
})

/** Brings the window back (from the tray, the Dock, or a second launch). */
function showWindow(): void {
  if (!mainWindow) return

  if (mainWindow.isMinimized()) mainWindow.restore()

  mainWindow.show()
  mainWindow.focus()
}

/** Shows the window on a page of Kriya. */
function openPage(path: string): void {
  showWindow()
  void mainWindow?.loadURL(`${appUrl}${path}`)
}

/** Opens Settings → Runners in the window. */
function openRunnerSettings(): void {
  openPage("/settings/runners")
}

/** Whether to quit even though turns are running (they would fail). */
async function confirmQuitDuringTurns(): Promise<boolean> {
  const turns = runner.status().activeTurns

  if (turns === 0) return true

  const answer = await dialog.showMessageBox({
    type: "warning",
    buttons: ["Quit", "Keep running"],
    defaultId: 1,
    cancelId: 1,
    message: `${turns === 1 ? "A bot is" : `${turns} bots are`} working on this computer.`,
    detail: "Quitting stops their turns. Keep Kriyabot running to let them finish.",
  })

  return answer.response === 0
}

const primary = app.requestSingleInstanceLock()

if (!primary) {
  app.quit()
} else {
  app.on("second-instance", showWindow)
  app.on("activate", showWindow)

  // A terminal's Ctrl-C or a system shutdown quits the same way the menu does.
  process.on("SIGINT", () => app.quit())
  process.on("SIGTERM", () => app.quit())

  // The runner lives on in the tray; quitting is explicit.
  app.on("window-all-closed", () => {})

  app.on("before-quit", (event) => {
    if (quitPhase === "done") return

    event.preventDefault()

    if (quitPhase === "stopping") return

    quitPhase = "stopping"

    void (async () => {
      const quit = await confirmQuitDuringTurns()

      if (!quit) {
        quitPhase = "running"

        return
      }

      await runner.stop()
      quitPhase = "done"
      app.quit()
    })()
  })

  app.once("ready", () => void start())
}

/** Everything that needs the app ready: environment, window, bridge, menu, tray, runner. */
async function start(): Promise<void> {
  await loadShellEnvironment(log)
  restrictPermissions(appUrl)

  const hidden = process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAtLogin

  mainWindow = createMainWindow({
    appUrl,
    preload: join(import.meta.dirname, "preload.cjs"),
    log,
    hidden,
    quitting: () => quitPhase !== "running",
  })

  registerIpc({ appUrl, runner, window: () => mainWindow })
  setAppMenu({ openSettings: () => openPage("/settings"), openRunners: openRunnerSettings })

  createTray({
    icon: join(import.meta.dirname, "icon.png"),
    runner,
    show: showWindow,
    openRunners: openRunnerSettings,
  })

  runner.start()
  startUpdater(log)
  log.info(`Kriyabot ${app.getVersion()} started for ${appUrl}`)
}
