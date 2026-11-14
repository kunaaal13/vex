import { z } from "zod"

import type { PlanUsage } from "./plan-usage"

/**
 * The desktop app (`apps/desktop`): an Electron window around the web app that also runs this
 * computer's local runner. These are the calls between the page and the app's main process.
 */

/**
 * What the desktop app's built-in runner is doing: not paired yet, reaching Kriya, or connected
 * and taking turns.
 */
export const DesktopRunnerState = z.enum(["unpaired", "connecting", "online"])

export type DesktopRunnerState = z.infer<typeof DesktopRunnerState>

/** The built-in runner's state, for Settings → Runners. */
export const DesktopRunnerStatus = z.object({
  state: DesktopRunnerState,
  /** The runner's id in Kriya once paired, so Settings can mark "This computer". */
  runnerId: z.string().nullable(),
  name: z.string().nullable(),
  /** Turns running on this computer now. */
  activeTurns: z.number().int().nonnegative(),
  /** Why the runner stopped on its own (it was removed in Settings), shown until the next pairing. */
  notice: z.string().nullable(),
})

export type DesktopRunnerStatus = z.infer<typeof DesktopRunnerStatus>

/** Pairs the built-in runner with a one-time token from `createRunnerPairing`. */
export const PairDesktopRunnerInput = z.object({
  pairToken: z.string().min(8).max(200),
})

export type PairDesktopRunnerInput = z.infer<typeof PairDesktopRunnerInput>

/** The theme the page shows, so the window chrome and traffic lights follow it. */
export const DesktopTheme = z.enum(["system", "light", "dark"])

export type DesktopTheme = z.infer<typeof DesktopTheme>

/** The dock (or launcher) badge: how many things need the user; 0 clears it. */
export const DesktopBadgeInput = z.object({ count: z.number().int().min(0).max(9999) })

export type DesktopBadgeInput = z.infer<typeof DesktopBadgeInput>

/** A native notification the page asks the app to show; a click opens `path` in the window. */
export const DesktopNotice = z.object({
  title: z.string().max(300),
  body: z.string().max(2000),
  path: z.string().startsWith("/").max(2000),
  /** A later notice with the same tag replaces this one. */
  tag: z.string().max(300),
})

export type DesktopNotice = z.infer<typeof DesktopNotice>

/** An app update that has downloaded and installs on restart (or on the next quit). */
export const DesktopUpdate = z.object({
  version: z.string(),
  /** The release notes as plain text, possibly empty. */
  notes: z.string(),
})

export type DesktopUpdate = z.infer<typeof DesktopUpdate>

/** How strongly the window blurs the desktop behind its see-through surfaces (macOS), in points. */
export const DesktopWindowBlur = z.object({ radius: z.number().int().min(0).max(64) })

export type DesktopWindowBlur = z.infer<typeof DesktopWindowBlur>

/** The Dock icon the user picked in Settings → Appearance (macOS); `default` is the bundle's own. */
export const DesktopAppIcon = z.enum(["default", "daylight", "mono", "noir"])

export type DesktopAppIcon = z.infer<typeof DesktopAppIcon>

/** A find-in-page search over the window: the text, and which way to step from the active match. */
export const DesktopFindInput = z.object({
  text: z.string().min(1).max(1000),
  /** False starts a new search; true steps to the next or previous match of the same text. */
  findNext: z.boolean(),
  forward: z.boolean(),
})

export type DesktopFindInput = z.infer<typeof DesktopFindInput>

/** Where a find-in-page search stands: the active match (1-based, 0 for none) and the total. */
export const DesktopFindResult = z.object({
  activeMatchOrdinal: z.number().int().nonnegative(),
  matches: z.number().int().nonnegative(),
})

export type DesktopFindResult = z.infer<typeof DesktopFindResult>

/** The argument the main process passes the preload with Kriya's API origin. */
export const DESKTOP_API_ARG = "--kriyabot-api="

/** IPC channel names between the preload script and the main process. */
export const DESKTOP_CHANNELS = {
  setTheme: "kriyabot:set-theme",
  planUsage: "kriyabot:plan-usage",
  pickFolder: "kriyabot:pick-folder",
  notify: "kriyabot:notify",
  navigate: "kriyabot:navigate",
  setBadge: "kriyabot:set-badge",
  setWindowBlur: "kriyabot:set-window-blur",
  appIcon: "kriyabot:app-icon",
  setAppIcon: "kriyabot:set-app-icon",
  runnerStatus: "kriyabot:runner-status",
  runnerPair: "kriyabot:runner-pair",
  runnerUnpair: "kriyabot:runner-unpair",
  runnerStatusChanged: "kriyabot:runner-status-changed",
  updateStatus: "kriyabot:update-status",
  updateReady: "kriyabot:update-ready",
  updateRestart: "kriyabot:update-restart",
  find: "kriyabot:find",
  stopFind: "kriyabot:stop-find",
  foundInPage: "kriyabot:found-in-page",
} as const

/** The API the preload script puts on `window.kriyabotDesktop`; absent in a plain browser. */
export interface DesktopBridge {
  /** `process.platform` of the computer the app runs on. */
  readonly platform: string
  /** The app's own version. */
  readonly version: string
  /**
   * Kriya's API origin (`https://…`). HTTP goes through the page's own origin (`/api/…`, proxied
   * by the app with the session); only the agents sockets connect here directly.
   */
  readonly apiOrigin: string
  setTheme: (theme: DesktopTheme) => Promise<void>
  setBadge: (input: DesktopBadgeInput) => Promise<void>
  /** Sets the glass blur behind the window (macOS; elsewhere a no-op). */
  setWindowBlur: (input: DesktopWindowBlur) => Promise<void>
  /** The Dock icon (macOS; elsewhere `current` answers `default` and `set` does nothing). */
  readonly appIcon: {
    current: () => Promise<DesktopAppIcon>
    /** Shows `icon` in the Dock now and at every launch. */
    set: (icon: DesktopAppIcon) => Promise<void>
  }
  /** Plan usage from this computer's own Claude Code and Codex logins (the runner's). */
  planUsage: () => Promise<PlanUsage[]>
  /** Opens the native folder picker (to add a project on this computer); null when cancelled. */
  pickFolder: () => Promise<string | null>
  /** Shows a native notification; clicking it brings the window up on `path`. */
  notify: (notice: DesktopNotice) => Promise<void>
  /** Calls `listener` with a path the app wants shown (a clicked notification, a link); unsubscribes. */
  onNavigate: (listener: (path: string) => void) => () => void
  readonly runner: {
    status: () => Promise<DesktopRunnerStatus>
    pair: (input: PairDesktopRunnerInput) => Promise<DesktopRunnerStatus>
    /** Forgets this computer's pairing and stops the runner (the server row stays until removed). */
    unpair: () => Promise<DesktopRunnerStatus>
    /** Calls `listener` on every status change; returns the unsubscribe. */
    onStatus: (listener: (status: DesktopRunnerStatus) => void) => () => void
  }
  readonly update: {
    /** The update waiting to install, or null. */
    ready: () => Promise<DesktopUpdate | null>
    /** Calls `listener` when an update has downloaded; returns the unsubscribe. */
    onReady: (listener: (update: DesktopUpdate) => void) => () => void
    /** Quits through the app's usual quit (it asks first while bots work), then installs and relaunches. */
    restart: () => Promise<void>
  }
  /** Chromium's find in page over the window, for the page's own find bar. */
  readonly find: {
    /** Starts or steps a search; results arrive through `onResult`. */
    start: (input: DesktopFindInput) => Promise<void>
    /** Ends the search and clears its highlights. */
    stop: () => Promise<void>
    /** Calls `listener` with each search result; returns the unsubscribe. */
    onResult: (listener: (result: DesktopFindResult) => void) => () => void
  }
}
