import { DESKTOP_API_ARG } from "@vex/core/protocol/desktop"
import { errorMessage } from "@vex/core/utils/errors"
import type { RunnerLog } from "@vex/runner/log"
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type HandlerDetails,
  nativeTheme,
  session,
  shell,
  systemPreferences,
  type WebContents,
  type WindowOpenHandlerResponse,
} from "electron"

import { APP_DISPLAY_NAME } from "../app-name"
import { attachContextMenu } from "./context-menu"
import { watchRenderer } from "./renderer-watch"
import { unreachablePageUrl } from "./unreachable-page"
import { isPageUrl, isSafeExternalUrl, PAGE_ORIGIN } from "./urls"
import { applyWindowBlur, DEFAULT_WINDOW_BLUR } from "./window-glass"
import { restoreWindowState, saveWindowState } from "./window-state"

/** Permissions the page may use, all from Vex's own origin; everything else is refused. */
const ALLOWED_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "notifications",
  "fullscreen",
  "media",
])

/** Chromium's code for a navigation the app itself cancelled; not a failure to show. */
const ERR_ABORTED = -3

/**
 * Where macOS draws the traffic lights: centred in the web app's 44px header row, so they sit in
 * the sidebar header (the web app pads it for them under `[data-desktop="darwin"]`).
 */
const TRAFFIC_LIGHTS = { x: 16, y: 15 }

/** What the main window needs from the app around it. */
export interface MainWindowOptions {
  /** Vex's API origin, handed to the preload for the agents sockets. */
  apiOrigin: string
  preload: string
  log: RunnerLog
  /** Open without showing (the app started at login). */
  hidden: boolean
  /** True once the app is quitting, so closing the window really closes it. */
  quitting: () => boolean
  /**
   * Answers an open quit question with "no", when one is up; true when it did. Closing the window
   * is a way to dismiss the question, never a way to agree to the quit it asks about.
   */
  cancelQuitQuestion: () => boolean
}

/** Shows a web link in the system browser; anything else is dropped. */
function openExternal(url: string, log: RunnerLog): void {
  if (!isSafeExternalUrl(url)) {
    log.error(`Refused to open a link that is not a web address`)

    return
  }

  // The OS can fail to find a handler; that is a line in the log, not an unhandled rejection.
  shell.openExternal(url).catch((cause: unknown) => {
    log.error(`Could not open a link in the browser: ${errorMessage(cause, "unknown error")}`)
  })
}

/**
 * Locks a window's contents to the app's own pages: links elsewhere open in the system browser,
 * `<webview>` is refused, and new windows are allowed only for the app's pages (or the blank
 * window the page fills in itself, as the browser hand-off card does).
 */
function harden(contents: WebContents, log: RunnerLog): void {
  contents.setWindowOpenHandler((details: HandlerDetails): WindowOpenHandlerResponse => {
    const blank = details.url === "about:blank"

    if (blank || isPageUrl(details.url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
        },
      }
    }

    openExternal(details.url, log)

    return { action: "deny" }
  })

  contents.on("did-create-window", (child) => harden(child.webContents, log))

  contents.on("will-navigate", (event, url) => {
    if (isPageUrl(url)) return

    event.preventDefault()
    openExternal(url, log)

    // A blank window the page pointed elsewhere has done its job.
    const owner = BrowserWindow.fromWebContents(contents)
    const blankChild = owner && contents.getURL() === "about:blank"

    if (blankChild) owner.close()
  })

  // A page of the app's own that a server redirects elsewhere is held to the same rule as a link.
  contents.on("will-redirect", (details) => {
    if (!details.isMainFrame || isPageUrl(details.url)) return

    details.preventDefault()
    openExternal(details.url, log)
  })

  contents.on("will-attach-webview", (event) => event.preventDefault())
}

/** Whether `origin` is one of the app's own pages asking for a permission it needs. */
const allowed = (permission: string, origin: string) =>
  ALLOWED_PERMISSIONS.has(permission) && isPageUrl(origin)

/** Grants the page's permission asks from the app's own pages only, and only the ones it needs. */
export function restrictPermissions(): void {
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) =>
    allowed(permission, origin),
  )

  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!allowed(permission, details.requestingUrl || contents.getURL())) {
      callback(false)

      return
    }

    // Voice messages: macOS asks for the microphone once, for the whole app.
    const microphone = permission === "media" && process.platform === "darwin"

    if (!microphone) {
      callback(true)

      return
    }

    void (async () => {
      const granted = await systemPreferences.askForMediaAccess("microphone")

      callback(granted)
    })()
  })
}

/** Opens Vex's main window: sandboxed, with only the preload's small bridge to the app. */
export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const { log } = options
  const restored = restoreWindowState()

  const windowOptions: BrowserWindowConstructorOptions = {
    ...restored.bounds,
    minWidth: 380,
    minHeight: 520,
    show: false,
    title: APP_DISPLAY_NAME,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#101010" : "#ffffff",
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      // Off: macOS autocorrect rides on the spellchecker and rewrites names, commands and code
      // as they are typed.
      spellcheck: false,
      additionalArguments: [`${DESKTOP_API_ARG}${options.apiOrigin}`],
    },
  }

  // macOS: no title bar, the traffic lights sit in the page; Linux keeps the system frame. The
  // window is frosted glass: clear, with the desktop behind it blurred (`applyWindowBlur`, Apple's
  // vibrancy until then), and the page draws its surfaces at `--window-opacity`.
  if (process.platform === "darwin") {
    windowOptions.titleBarStyle = "hiddenInset"
    windowOptions.trafficLightPosition = TRAFFIC_LIGHTS
    windowOptions.vibrancy = "under-window"
    windowOptions.visualEffectState = "followWindow"
    windowOptions.backgroundColor = "#00000000"
  }

  const window = new BrowserWindow(windowOptions)

  harden(window.webContents, log)
  attachContextMenu(window)
  watchRenderer(window, log)

  window.once("ready-to-show", () => {
    // The page sends the saved strength once it loads (Settings → Appearance).
    applyWindowBlur(window, DEFAULT_WINDOW_BLUR, log)

    if (restored.maximized) window.maximize()

    if (!options.hidden) window.show()
  })

  window.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === ERR_ABORTED) return

    log.error(`Could not load ${url}: ${description} (${code})`)

    void window.loadURL(
      unreachablePageUrl({ detail: `The page did not load: ${description} (${code}).` }),
    )
  })

  // On macOS closing hides: the runner keeps taking turns and the Dock icon brings the window back.
  // Elsewhere nothing would be left to reopen it, so closing quits (asking first while turns run).
  window.on("close", (event) => {
    saveWindowState(window)

    if (options.quitting()) return

    event.preventDefault()

    if (options.cancelQuitQuestion()) return

    if (process.platform === "darwin") window.hide()
    else app.quit()
  })

  void window.loadURL(`${PAGE_ORIGIN}/`)

  return window
}
