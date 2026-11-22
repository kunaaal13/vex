/**
 * Vex's desktop app: the UI in a hardened window (served from `app://vex`, talking to Vex's
 * API through the main process), plus this computer's runner, so bots set to "Runs on: <this
 * computer>" take turns here with its own Codex and Claude Code logins.
 */
import { existsSync, renameSync } from "node:fs"
import { join, resolve } from "node:path"

import { DESKTOP_CHANNELS } from "@vex/core/protocol/desktop"
import { errorMessage } from "@vex/core/utils/errors"
import type { AdapterCommand, AdapterLauncher } from "@vex/runner/adapter"
import {
  findAdapterScript,
  findClaudeBinary,
  findCodexBinary,
  stopAllAdapters,
} from "@vex/runner/adapter"
import { defaultWorkspaceRoot } from "@vex/runner/workspace-root"
import { app, type BrowserWindow, powerMonitor, session } from "electron"

import { startAppIcon } from "./app-icon"
import { appIdentity } from "./app-identity"
import { createAppLog } from "./app-log"
import { setAppMenu } from "./app-menu"
import { APP_DISPLAY_NAME } from "./app-name"
import { SessionToken } from "./credentials/session-token"
import { registerIpc } from "./ipc"
import { LocalPlanUsage } from "./local-execution/plan-usage-local"
import { RunnerHost } from "./local-execution/runner-host"
import { loadShellEnvironment } from "./local-execution/shell-env"
import { showNotice } from "./notifications"
import { confirmQuit } from "./quit-confirmation"
import { askQuit, cancelQuit, confirmQuitAgain, pendingQuit, type QuitPage } from "./quit-dialog"
import { asksOnQuit } from "./quit-prompt"
import { createUpdater } from "./updater"
import { handlePageProtocol, registerPageScheme, signApiRequests } from "./window/app-protocol"
import { adoptPreviousOriginStorage } from "./window/origin-storage"
import {
  deepLinkPath,
  isAppLink,
  isPageUrl,
  LINK_SCHEMES,
  PAGE_ORIGIN,
  resolveAppUrl,
  resolveDevServerUrl,
} from "./window/urls"
import { limitWebRtc } from "./window/webrtc"
import { createMainWindow, restrictPermissions } from "./window/window"
import { applyWindowBlur } from "./window/window-glass"

// AppImage launchers can add this switch when user namespaces are unavailable.
if (process.platform === "linux" && app.commandLine.hasSwitch("no-sandbox")) {
  console.error("Vex requires the Chromium sandbox. Use a Linux package with sandbox support.")
  process.exit(1)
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
 * this build before. If the move fails, keep using the old folder and retry on the next launch.
 */
function adoptPreviousDataFolder(previousName: string, currentName: string): string {
  const appData = app.getPath("appData")
  const current = join(appData, currentName)
  const previous = join(appData, previousName)

  if (existsSync(current) || !existsSync(previous)) return current

  try {
    renameSync(previous, current)

    return current
  } catch {
    return previous
  }
}

// People see the app as Vex (`APP_DISPLAY_NAME`: bundle, menu, window, dialogs), and so is the
// internal name (`appIdentity`): Electron derives the `safeStorage` keychain entry and the log
// folder from it, so macOS asks for "Vex Safe Storage" rather than the old "Kriyabot" entry.
// Secrets sealed under the old name cannot be opened by the new one, which costs one sign-in and
// one re-pair. Development keeps its own name, so its data never replaces the installed app's.
app.setName(appIdentity(app.isPackaged))

// A development build keeps its secrets in a marked file (see `credentials/secret-store.ts`) and
// gives Chromium an in-memory keychain: macOS does not remember a keychain grant for an ad-hoc
// signed bundle, so it would ask on every launch, for credentials a dev build never stores there.
if (!app.isPackaged) app.commandLine.appendSwitch("use-mock-keychain")

const dataFolder = adoptPreviousDataFolder(
  app.isPackaged ? "Kriyabot" : "Kriyabot Dev",
  app.isPackaged ? DATA_FOLDER.packaged : DATA_FOLDER.development,
)

app.setPath("userData", dataFolder)

app.setAboutPanelOptions({ applicationName: APP_DISPLAY_NAME })

// `app://` must be a privileged scheme before the app is ready.
registerPageScheme()

const log = createAppLog()

/** How long a fatal error waits for the CLIs' process groups to stop before the app exits. */
const FATAL_STOP_BUDGET_MS = 3_000

// Electron answers an uncaught main-process error with a modal dialog, which blocks whatever is
// driving the app. Log it instead. A thrown error leaves the process in an unknown state, so the
// app exits, after ending the CLIs it started so none is left running alone; a rejected promise
// nobody awaited is only logged, since one failed background call is no reason to quit.
process.on("unhandledRejection", (cause) => {
  log.error(`unhandledRejection: ${errorMessage(cause, "unknown error")}`)
})
process.on("uncaughtException", (cause) => {
  log.error(`uncaughtException: ${errorMessage(cause, "unknown error")}`)

  const budget = new Promise<void>((done) => setTimeout(done, FATAL_STOP_BUDGET_MS).unref())

  void Promise.race([stopAllAdapters().catch(() => undefined), budget]).finally(() =>
    process.exit(1),
  )
})

/** The origin a build talks to unless told otherwise; a token saved before binding belongs to it. */
const defaultAppUrl = resolveAppUrl({ argv: [], env: undefined, baked: process.env.VEX_BAKED_URL })

const appUrl = resolveAppUrl({
  argv: process.argv,
  env: process.env["VEX_URL"] ?? process.env["KRIYABOT_URL"],
  // Replaced with the production origin by `scripts/build.ts`; unset in development.
  baked: process.env.VEX_BAKED_URL,
  packaged: app.isPackaged,
})
const token = new SessionToken(appUrl, defaultAppUrl)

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
  root: defaultWorkspaceRoot(),
  version: `desktop ${app.getVersion()}`,
  launch: launchAdapter,
  log,
  // The runner only works while the app runs, so pairing turns on opening at login.
  onPaired: () => {
    if (app.isPackaged && (process.platform === "darwin" || process.platform === "win32")) {
      app.setLoginItemSettings({ openAtLogin: true })
    }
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

/** Opens Settings → Computers in the window. */
function openRunnerSettings(): void {
  openPage("/settings/runners")
}

/** A quit that never asks: a terminal's Ctrl-C or a system shutdown. */
let quitWithoutAsking = false

/**
 * How long quitting waits for the runner to end the CLIs it started: a turn's CLI can hold its
 * shutdown open, and an app that hangs on quit is worse than one leaving it to finish alone.
 */
const QUIT_RUNNER_STOP_BUDGET_MS = 900

/**
 * The budget while a turn still runs: its CLI closes stdin, waits, then takes SIGTERM and only then
 * SIGKILL, so a shorter budget would leave it working on disk after the person quit.
 */
const QUIT_RUNNER_STOP_WITH_TURNS_BUDGET_MS = 4_000

/**
 * The window's page as the quit question sees it: brought up first so the question is seen, and
 * watched so a page that goes away cannot leave the quit waiting. Null when there is no page to
 * ask — no window, or one still loading — and the quit then goes ahead.
 */
function quitPage(): QuitPage | null {
  const window = mainWindow
  const contents = window?.webContents

  if (!window || window.isDestroyed() || !contents || contents.isDestroyed()) return null

  return {
    reveal: () => {
      if (window.isMinimized()) window.restore()

      if (process.platform === "darwin") {
        app.show()
        app.focus({ steal: true })
      }

      window.show()
      window.focus()
    },
    send: (request) => {
      // A page that is loading or has crashed cannot hear the question yet; it is asked once it
      // has loaded, rather than skipping a question the running turns make unavoidable.
      if (contents.isCrashed()) contents.reload()

      if (contents.isLoadingMainFrame() || contents.isCrashed()) {
        contents.once("did-finish-load", () => {
          // A question the app stopped waiting on is not delivered late.
          if (pendingQuit()?.id !== request.id || contents.isDestroyed()) return

          if (isPageUrl(contents.getURL())) contents.send(DESKTOP_CHANNELS.quitRequest, request)
        })

        return
      }

      if (isPageUrl(contents.getURL())) contents.send(DESKTOP_CHANNELS.quitRequest, request)
    },
    withdraw: (id) => {
      if (!contents.isDestroyed()) contents.send(DESKTOP_CHANNELS.quitWithdrawn, id)
    },
    onGone: (listener) => {
      const gone = () => listener()

      // A renderer crash ends the question at once, as a closed window does.
      contents.once("destroyed", gone)
      contents.once("render-process-gone", gone)

      return () => {
        contents.off("destroyed", gone)
        contents.off("render-process-gone", gone)
      }
    },
  }
}

/** Ends the runner and its CLIs, giving up after the quit budget so the app always exits. */
async function stopRunnerForQuit(): Promise<void> {
  const budget =
    runner.runningTurns().length > 0
      ? QUIT_RUNNER_STOP_WITH_TURNS_BUDGET_MS
      : QUIT_RUNNER_STOP_BUDGET_MS

  const expired = new Promise<void>((expire) => {
    setTimeout(expire, budget).unref()
  })

  const stopped = runner.stop().catch((cause: unknown) => {
    log.error(`Runner did not stop for quit: ${errorMessage(cause, "unknown error")}`)
  })

  await Promise.race([stopped, expired])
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

    // Quit asked again while its question is open answers it, so ⌘Q twice quits.
    if (quitPhase === "stopping") {
      confirmQuitAgain()

      return
    }

    quitPhase = "stopping"

    void (async () => {
      try {
        const quit = await confirmQuit({
          withoutAsking: quitWithoutAsking,
          restarting: updater.restarting(),
          turns: runner.runningTurns().map((turn) => ({
            id: turn.turnId,
            text: turn.text,
            startedAt: turn.startedAt,
          })),
          asksOnQuit,
          ask: async (request) => askQuit(quitPage(), request),
        })

        if (!quit) {
          quitPhase = "running"
          updater.cancelRestart()

          return
        }

        // Nothing intercepts the quit that follows: `finishQuit` quits again, and this time the
        // app goes through, installing the update first when this quit was a restart into one.
        quitPhase = "done"

        await stopRunnerForQuit()
        updater.finishQuit()
      } catch (cause) {
        // A failed question must not leave the app unable to quit again.
        log.error(`Quit did not finish: ${errorMessage(cause, "unknown error")}`)
        quitPhase = "running"
      }
    })()
  })

  app.once("ready", () => void start())
}

/**
 * This run's dev server key, taken out of the environment before anything spawns: the login shell
 * probe and the runner's Git commands inherit `process.env`, and only the dev server and this
 * process have any business holding it.
 */
const devKey = process.env["VEX_LAUNCH_KEY"] ?? null

delete process.env["VEX_LAUNCH_KEY"]

/** Claiming the link schemes only matters for the next link, so it waits for the window. */
const LINK_REGISTRATION_DELAY_MS = 3_000

/**
 * Everything that needs the app ready: environment, window, bridge, menu, runner. Only the
 * runner and the plan-usage read need the login shell's environment, so its probe runs beside
 * the window's boot rather than ahead of it: an interactive `zsh` costs over a second.
 */
async function start(): Promise<void> {
  const shellEnv = loadShellEnvironment(log)

  restrictPermissions()
  limitWebRtc()

  const protocolOptions = {
    apiOrigin: appUrl,
    pageDir: join(import.meta.dirname, "renderer"),
    // `scripts/dev.ts` sets it; a packaged app always serves its own files.
    devServer: app.isPackaged ? null : resolveDevServerUrl(process.env["VEX_RENDERER_URL"]),
    devKey: app.isPackaged ? null : devKey,
    token,
    client: `desktop/${app.getVersion()}`,
    log,
  }

  handlePageProtocol(protocolOptions)
  signApiRequests(session.defaultSession, protocolOptions)

  // The page moved from `app://kriyabot` to `app://vex`, and localStorage is per origin: carry the
  // stored theme, panels and unsent drafts across before the window shows.
  await adoptPreviousOriginStorage(session.defaultSession)

  const hidden =
    process.argv.includes("--hidden") ||
    (process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin)

  mainWindow = createMainWindow({
    apiOrigin: appUrl,
    preload: join(import.meta.dirname, "preload.cjs"),
    log,
    hidden,
    quitting: () => quitPhase === "done",
    cancelQuitQuestion: cancelQuit,
  })

  startAppIcon(mainWindow, log)

  mainWindow.on("closed", () => {
    mainWindow = null
  })

  /** Plan usage reads the logins the login shell's environment points at, so it waits for it. */
  const planUsage = async () => {
    await shellEnv

    return localPlanUsage.read()
  }

  registerIpc({
    runner,
    window: () => mainWindow,
    notify: (notice) => showNotice(notice, openPage),
    planUsage,
    setWindowBlur: (radius) => {
      if (mainWindow) applyWindowBlur(mainWindow, radius, log)
    },
    updater,
  })
  setAppMenu({ openSettings: () => openPage("/settings"), openRunners: openRunnerSettings })

  // In development the dev bundle takes `kriyabot://` links (it declares the scheme on macOS; Linux
  // needs the app folder to start it), until the packaged app runs and takes them back.
  // Both schemes are claimed: `vex://` for new links, `kriyabot://` for the ones already sent.
  // A link that arrives before this runs still reaches the app through `open-url`.
  setTimeout(() => {
    for (const scheme of LINK_SCHEMES) {
      if (app.isPackaged) app.setAsDefaultProtocolClient(scheme)
      else app.setAsDefaultProtocolClient(scheme, process.execPath, [resolve(app.getAppPath())])
    }
  }, LINK_REGISTRATION_DELAY_MS).unref()

  const firstLink = pendingLink ?? process.argv.find(isAppLink)

  if (firstLink) openLink(firstLink)

  void shellEnv
    .then(() => runner.start())
    .catch((cause: unknown) => {
      log.error(`The runner did not start: ${errorMessage(cause, "unknown error")}`)
    })
  void updater.start()
  log.info(`Vex ${app.getVersion()} started for ${appUrl}`)
}
