import { z } from "zod"

import type { PlanUsage } from "../engines/plan-usage-schema"

/**
 * The desktop app (`apps/desktop`): an Electron window around the web app that also runs this
 * computer's local runner. These are the calls between the page and the app's main process.
 */

/**
 * What the desktop app's built-in runner is doing: not paired yet, reaching Vex, or connected
 * and taking turns.
 */
export const DesktopRunnerState = z.enum(["unpaired", "connecting", "online"])

export type DesktopRunnerState = z.infer<typeof DesktopRunnerState>

/** The built-in runner's state, for Settings → Computers. */
export const DesktopRunnerStatus = z.object({
  state: DesktopRunnerState,
  /** The runner's id in Vex once paired, so Settings can mark "This computer". */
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

/** One turn a quit would cut off, as the page lists it in the quit question. */
export const DesktopQuitTurn = z.object({
  /** The runner's id for the turn, so a row keeps its identity as the list changes. */
  id: z.string().max(200),
  /** What it is working on, on one line and already clipped by the runner. */
  text: z.string().max(200),
  /** When it started, in epoch milliseconds, for the elapsed time beside it. */
  startedAt: z.number().int().nonnegative(),
})

export type DesktopQuitTurn = z.infer<typeof DesktopQuitTurn>

/** A quit the app is waiting on the page to confirm. */
export const DesktopQuitRequest = z.object({
  /** Names this question, so the page cannot show the same one twice or answer it twice. */
  id: z.string().min(1).max(100),
  /** How many turns are running, even when `turns` lists only the first of them. */
  count: z.number().int().nonnegative(),
  /** The turns the quit would cut off, in the order the runner reports them. */
  turns: z.array(DesktopQuitTurn).max(50),
})

export type DesktopQuitRequest = z.infer<typeof DesktopQuitRequest>

/** The page's answer to a quit question. Whether to ask again lives in Settings, not here. */
export const DesktopQuitAnswer = z.object({
  /** The question it answers, so a stale dialog cannot settle a newer one. */
  id: z.string().min(1).max(100),
  quit: z.boolean(),
})

export type DesktopQuitAnswer = z.infer<typeof DesktopQuitAnswer>

/** How strongly the window blurs the desktop behind its see-through surfaces (macOS), in points. */
export const DesktopWindowBlur = z.object({ radius: z.number().int().min(0).max(64) })

export type DesktopWindowBlur = z.infer<typeof DesktopWindowBlur>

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

/** The argument the main process passes the preload with Vex's API origin. */
export const DESKTOP_API_ARG = "--kriyabot-api="

/** IPC channel names between the preload script and the main process. */
export const DESKTOP_CHANNELS = {
  setTheme: "kriyabot:set-theme",
  planUsage: "kriyabot:plan-usage",
  pickFolder: "kriyabot:pick-folder",
  openExternal: "kriyabot:open-external",
  notify: "kriyabot:notify",
  navigate: "kriyabot:navigate",
  setBadge: "kriyabot:set-badge",
  setWindowBlur: "kriyabot:set-window-blur",
  runnerStatus: "kriyabot:runner-status",
  runnerPair: "kriyabot:runner-pair",
  runnerUnpair: "kriyabot:runner-unpair",
  runnerStatusChanged: "kriyabot:runner-status-changed",
  updateStatus: "kriyabot:update-status",
  updateReady: "kriyabot:update-ready",
  updateRestart: "kriyabot:update-restart",
  quitRequest: "kriyabot:quit-request",
  quitPending: "kriyabot:quit-pending",
  quitWithdrawn: "kriyabot:quit-withdrawn",
  quitAnswer: "kriyabot:quit-answer",
  quitAsks: "kriyabot:quit-asks",
  quitSetAsks: "kriyabot:quit-set-asks",
  accessibility: "kriyabot:accessibility",
  accessibilityChanged: "kriyabot:accessibility-changed",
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
   * Vex's API origin (`https://…`). HTTP goes through the page's own origin (`/api/…`, proxied
   * by the app with the session); only the agents sockets connect here directly.
   */
  readonly apiOrigin: string
  setTheme: (theme: DesktopTheme) => Promise<void>
  setBadge: (input: DesktopBadgeInput) => Promise<void>
  /** Sets the glass blur behind the window (macOS; elsewhere a no-op). */
  setWindowBlur: (input: DesktopWindowBlur) => Promise<void>
  /** Plan usage from this computer's own Claude Code and Codex logins (the runner's). */
  planUsage: () => Promise<PlanUsage[]>
  /** Opens the native folder picker (to add a project on this computer); null when cancelled. */
  pickFolder: () => Promise<string | null>
  /** Opens a web address in the system browser; false when the computer would not open it. */
  openExternal: (url: string) => Promise<boolean>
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
  /** Asking before quitting, in the page's own dialog rather than a native alert. */
  readonly quit: {
    /** Calls `listener` when the app is about to quit; the app waits for `answer`. */
    onRequest: (listener: (request: DesktopQuitRequest) => void) => () => void
    /** The question already waiting when the page mounted, or null; asks once on mount. */
    pending: () => Promise<DesktopQuitRequest | null>
    /**
     * Calls `listener` when the app withdrew a question it stopped waiting on (a window close, or
     * a page that never answered), so the page can take the question down.
     */
    onWithdrawn: (listener: (id: string) => void) => () => void
    /** Answers the app's quit question; false when the app is no longer waiting on that one. */
    answer: (answer: DesktopQuitAnswer) => Promise<boolean>
    /** Whether quitting asks first (false once "Don't ask again" was ticked). */
    asks: () => Promise<boolean>
    /** Turns the quit question on or off for good, from Settings. */
    setAsks: (asks: boolean) => Promise<void>
  }
  /** Whether native accessibility needs the full document, including offscreen rows. */
  readonly accessibility?: {
    read: () => Promise<boolean>
    onChange: (listener: (enabled: boolean) => void) => () => void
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
