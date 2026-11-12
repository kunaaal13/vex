import { z } from "zod"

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

/** The built-in runner's state, for Settings → Runners and the tray. */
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

/** IPC channel names between the preload script and the main process. */
export const DESKTOP_CHANNELS = {
  runnerStatus: "kriyabot:runner-status",
  runnerPair: "kriyabot:runner-pair",
  runnerUnpair: "kriyabot:runner-unpair",
  runnerStatusChanged: "kriyabot:runner-status-changed",
} as const

/** The API the preload script puts on `window.kriyabotDesktop`; absent in a plain browser. */
export interface DesktopBridge {
  /** `process.platform` of the computer the app runs on. */
  readonly platform: string
  /** The app's own version. */
  readonly version: string
  readonly runner: {
    status: () => Promise<DesktopRunnerStatus>
    pair: (input: PairDesktopRunnerInput) => Promise<DesktopRunnerStatus>
    /** Forgets this computer's pairing and stops the runner (the server row stays until removed). */
    unpair: () => Promise<DesktopRunnerStatus>
    /** Calls `listener` on every status change; returns the unsubscribe. */
    onStatus: (listener: (status: DesktopRunnerStatus) => void) => () => void
  }
}
