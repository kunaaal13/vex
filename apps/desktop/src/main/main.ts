/**
 * Vex's desktop app: the UI in a hardened window (served from `app://vex`, talking to Vex's
 * API through the main process), plus this computer's runner, so bots set to "Runs on: <this
 * computer>" take turns here with its own Codex and Claude Code logins.
 */
import { existsSync, renameSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

import { DESKTOP_CHANNELS } from "@vex/protocol/desktop"
import type { AdapterCommand, AdapterLauncher } from "@vex/runner/adapter"
import { findAdapterScript, findClaudeBinary, findCodexBinary } from "@vex/runner/adapter"
import { app, type BrowserWindow, dialog, powerMonitor, session } from "electron"

import { chooseAppIcon, savedAppIcon, showAppIcon } from "./app-icon"
import { createAppLog } from "./app-log"
import { setAppMenu } from "./app-menu"
import { APP_DISPLAY_NAME } from "./app-name"
import { handlePageProtocol, registerPageScheme, signApiRequests } from "./app-protocol"
import { registerIpc } from "./ipc"
import { showNotice } from "./notifications"
import { adoptPreviousOriginStorage } from "./origin-storage"
import { LocalPlanUsage } from "./plan-usage-local"
import { asksOnQuit, stopAskingOnQuit } from "./quit-prompt"
import { RunnerHost } from "./runner-host"
import { SessionToken } from "./session-token"
import { loadShellEnvironment } from "./shell-env"
import { createUpdater } from "./updater"
import { deepLinkPath, isAppLink, LINK_SCHEMES, PAGE_ORIGIN, resolveAppUrl } from "./urls"
import { limitWebRtc } from "./webrtc"
import { createMainWindow, restrictPermissions } from "./window"
import { applyWindowBlur } from "./window-glass"

/**
 * The folder bots work in, shared with the CLI runner's default. The pre-rename folder wins when
 * it is the only one there is: it holds the bots' folders, their shadow checkpoint repositories
 * and the delivery log, so starting in an empty `vex-workspace` would look like every bot's work
 * had vanished and would lose the base of every checkpoint diff.
 */
function workspaceRoot(): string {
  const current = join(homedir(), "vex-workspace")
  const previous = join(homedir(), "kriyabot-workspace")

  if (existsSync(current) || !existsSync(previous)) return current

  return previous
}

/**
 * The folder this app keeps its data in. It is not `app.getName()`: the name is what `safeStorage`
 * derives its keychain entry from, so it has to stay what it has always been (see below), while
 * the folder people see can be Vex's.
 */
const DATA_FOLDER = { packaged: "Vex", development: "Vex Dev" } as const

/**
 * Moves the data folder this app used before it was renamed from Kriya. It holds the session
 * token, the runner pairing, window state, the chosen icon and the Chromium profile, so a rename
 * that skipped this would sign every user out and unpair their runners.
 *
 * Runs before `app.setPath("userData", …)` and before any session or window exists. A folder that
 * already exists under the new name wins: it means the move already happened, or the user has run
 * this build before.
 */
function adoptPreviousDataFolder(previousName: string, currentName: string): void {
  const appData = app.getPath("appData")
  const current = join(appData, currentName)
  const previous = join(appData, previousName)

  if (existsSync(current) || !existsSync(previous)) return

  try {
    renameSync(previous, current)
  } catch {
    // A move that fails (permissions, a second copy running) leaves the old folder in place: the
    // app starts signed out rather than not starting at all.
  }
}

// People see the app as Vex (`APP_DISPLAY_NAME`: bundle, menu, window, dialogs). Its internal name
// stays "Kriyabot": Electron derives the `safeStorage` keychain entry from it (`<name> Safe
// Storage`), so renaming it would make every sealed secret unreadable — every user signed out and
// every desktop runner unpaired. The data folder is set explicitly below, so it can be Vex's
// without touching the name. Development keeps its own name, so its pairing never replaces the
// installed app's.
app.setName(app.isPackaged ? "Kriyabot" : "Kriyabot Dev")

const dataFolder = app.isPackaged ? DATA_FOLDER.packaged : DATA_FOLDER.development

adoptPreviousDataFolder(app.isPackaged ? "Kriyabot" : "Kriyabot Dev", dataFolder)

app.setPath("userData", join(app.getPath("appData"), dataFolder))

app.setAboutPanelOptions({ applicationName: APP_DISPLAY_NAME })

// `app://` must be a privileged scheme before the app is ready.
registerPageScheme()

const log = createAppLog()
const token = new SessionToken()

const appUrl = resolveAppUrl({
  argv: process.argv,
  env: process.env["VEX_URL"] ?? process.env["KRIYABOT_URL"],
  // Replaced with the production origin by `scripts/build.ts`; unset in development.
  baked: process.env.VEX_BAKED_URL,
})

/**
 * Runs in the adapter process before the adapter: drops `ELECTRON_RUN_AS_NODE` (needed only to
 * start it), so the CLI and the commands it runs see a plain environment, then loads the adapter.
 */
const ADAPTER_BOOT = `const script = process.argv[1]; delete process.env.ELECTRON_RUN_AS_NODE; const { pathToFileURL } = await import("node:url"); await import(pathToFileURL(script).href)`

/**
 * Starts each adapter's script with this app's own binary acting as Node, so no Node install is
 * needed. Codex gets its native binary as `CODEX_PATH`, so it never needs Node either. Packaged,
 * the adapters live in `Resources/runtime`; in development, beside this app.
 */
const launchAdapter: AdapterLauncher = (engine) => {
  const from = app.isPackaged ? join(process.resourcesPath, "runtime") : app.getAppPath()
  const script = findAdapterScript(engine, from)

  if (!script) return null

  const codex = engine === "codex" ? findCodexBinary(script) : null

  // Without its binary, codex-acp would start this app's binary for Codex: report it missing.
  if (engine === "codex" && !codex) return null

  const adapter: AdapterCommand = {
    command: process.execPath,
    args: ["--input-type=module", "-e", ADAPTER_BOOT, script],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  }

  if (codex) adapter.env["CODEX_PATH"] = codex

  return adapter
}

/** Plan usage from this computer's logins, renewing Claude's with the CLI that ships with the app. */
const localPlanUsage = new LocalPlanUsage(() => {
  const from = app.isPackaged ? join(process.resourcesPath, "runtime") : app.getAppPath()
  const script = findAdapterScript("claude-code", from)

  return script ? findClaudeBinary(script) : null
})

/** App updates; the quit flow finishes by installing one when the user chose Restart. */
const updater = createUpdater(log)

let mainWindow: BrowserWindow | null = null
let quitPhase: "running" | "stopping" | "done" = "running"

const runner = new RunnerHost({
  appUrl,
  root: workspaceRoot(),
  version: `desktop ${app.getVersion()}`,
  launch: launchAdapter,
  log,
  // The runner only works while the app runs, so pairing turns on opening at login.
  onPaired: () => {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true })
  },
})

/** Brings the window back (from the Dock or a second launch). */
function showWindow(): void {
  // Quitting destroys the window before the app exits; a Dock click in between must not touch it.
  if (!mainWindow || mainWindow.isDestroyed() || quitPhase !== "running") return

  if (mainWindow.isMinimized()) mainWindow.restore()

  mainWindow.show()
  mainWindow.focus()
}

/**
 * Shows the window on one of its pages. A loaded page navigates itself (no reload, its sockets
 * stay up); one still loading is pointed at the address.
 */
function openPage(path: string): void {
  showWindow()

  const contents = mainWindow?.webContents

  if (!contents || contents.isDestroyed()) return

  if (contents.isLoading()) {
    void contents.loadURL(`${PAGE_ORIGIN}${path}`)

    return
  }

  contents.send(DESKTOP_CHANNELS.navigate, path)
}

/** A `kriyabot://` link that arrived before the window existed. */
let pendingLink: string | null = null

/** Opens the page a `kriyabot://` link names (an invite), once the window exists. */
function openLink(link: string): void {
  const path = deepLinkPath(link)

  if (!path) return

  if (!mainWindow) {
    pendingLink = link

    return
  }

  openPage(path)
}

/** Opens Settings → Runners in the window. */
function openRunnerSettings(): void {
  openPage("/settings/runners")
}

/** A quit that never asks: a terminal's Ctrl-C, a shutdown, or restarting into an update. */
let quitWithoutAsking = false

/**
 * Whether to really quit. With bots working on this computer it always warns (their turns would
 * fail); otherwise it asks `Quit ${APP_DISPLAY_NAME}?` unless the user ticked "Don't ask again".
 */
async function confirmQuit(): Promise<boolean> {
  if (quitWithoutAsking || updater.restarting()) return true

  const turns = runner.status().activeTurns

  if (turns === 0) {
    if (!asksOnQuit()) return true

    const answer = await dialog.showMessageBox({
      type: "question",
      buttons: ["Quit", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      message: `Quit ${APP_DISPLAY_NAME}?`,
      detail:
        "Your bots stop running on this computer and you won't get notifications until you open Vex again.",
      checkboxLabel: "Don't ask again",
    })

    if (answer.response === 0 && answer.checkboxChecked) stopAskingOnQuit()

    return answer.response === 0
  }

  const answer = await dialog.showMessageBox({
    type: "warning",
    buttons: ["Quit", "Keep running"],
    defaultId: 1,
    cancelId: 1,
    message: `${turns === 1 ? "A bot is" : `${turns} bots are`} working on this computer.`,
    detail: "Quitting stops their turns. Keep Vex running to let them finish.",
  })

  return answer.response === 0
}

const primary = app.requestSingleInstanceLock()

if (!primary) {
  app.quit()
} else {
  // macOS hands links over here, even before the app is ready.
  app.on("open-url", (event, link) => {
    event.preventDefault()
    openLink(link)
  })

  // Linux starts a second instance with the link in its arguments.
  app.on("second-instance", (_event, argv) => {
    showWindow()

    const link = argv.find(isAppLink)

    if (link) openLink(link)
  })
  app.on("activate", showWindow)

  // A terminal's Ctrl-C or a system shutdown quits the same way the menu does.
  process.on("SIGINT", () => {
    quitWithoutAsking = true
    app.quit()
  })
  process.on("SIGTERM", () => {
    quitWithoutAsking = true
    app.quit()
  })

  // Logging out or shutting down must not wait on a question.
  app.once("ready", () => {
    powerMonitor.on("shutdown", () => {
      quitWithoutAsking = true
    })
  })

  // On macOS the app (and its runner) lives on in the Dock; quitting is explicit.
  app.on("window-all-closed", () => {})

  app.on("before-quit", (event) => {
    if (quitPhase === "done") return

    event.preventDefault()

    if (quitPhase === "stopping") return

    quitPhase = "stopping"

    void (async () => {
      const quit = await confirmQuit()

      if (!quit) {
        quitPhase = "running"
        updater.cancelRestart()

        return
      }

      await runner.stop()
      quitPhase = "done"
      updater.finishQuit()
    })()
  })

  app.once("ready", () => void start())
}

/** Everything that needs the app ready: environment, window, bridge, menu, runner. */
async function start(): Promise<void> {
  await loadShellEnvironment(log)
  restrictPermissions()
  limitWebRtc()

  const protocolOptions = {
    apiOrigin: appUrl,
    pageDir: join(import.meta.dirname, "renderer"),
    // `scripts/dev.ts` sets it; a packaged app always serves its own files.
    devServer: app.isPackaged ? null : (process.env["VEX_RENDERER_URL"] ?? null),
    token,
    client: `desktop/${app.getVersion()}`,
    log,
  }

  // The bundle's icon is the default one; any other pick goes on before the window shows.
  const appIcon = savedAppIcon()

  if (appIcon !== "default") showAppIcon(appIcon, log)

  handlePageProtocol(protocolOptions)
  signApiRequests(session.defaultSession, protocolOptions)

  // The page moved from `app://kriyabot` to `app://vex`, and localStorage is per origin: carry the
  // stored theme, panels and unsent drafts across before the window shows.
  await adoptPreviousOriginStorage(session.defaultSession)

  const hidden = process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAtLogin

  mainWindow = createMainWindow({
    apiOrigin: appUrl,
    preload: join(import.meta.dirname, "preload.cjs"),
    log,
    hidden,
    quitting: () => quitPhase !== "running",
  })

  mainWindow.on("closed", () => {
    mainWindow = null
  })

  registerIpc({
    runner,
    window: () => mainWindow,
    notify: (notice) => showNotice(notice, openPage),
    planUsage: () => localPlanUsage.read(),
    setWindowBlur: (radius) => {
      if (mainWindow) applyWindowBlur(mainWindow, radius, log)
    },
    appIcon: { current: savedAppIcon, choose: (icon) => chooseAppIcon(icon, log) },
    updater,
  })
  setAppMenu({ openSettings: () => openPage("/settings"), openRunners: openRunnerSettings })

  // In development the dev bundle takes `kriyabot://` links (it declares the scheme on macOS; Linux
  // needs the app folder to start it), until the packaged app runs and takes them back.
  // Both schemes are claimed: `vex://` for new links, `kriyabot://` for the ones already sent.
  for (const scheme of LINK_SCHEMES) {
    if (app.isPackaged) app.setAsDefaultProtocolClient(scheme)
    else app.setAsDefaultProtocolClient(scheme, process.execPath, [resolve(app.getAppPath())])
  }

  const firstLink = pendingLink ?? process.argv.find(isAppLink)

  if (firstLink) openLink(firstLink)

  runner.start()
  updater.start()
  log.info(`Vex ${app.getVersion()} started for ${appUrl}`)
}
