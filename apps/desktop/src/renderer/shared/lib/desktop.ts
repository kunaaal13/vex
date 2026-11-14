import type { DesktopBridge, DesktopRunnerStatus } from "@kriyabot/protocol/desktop"
import { isUndefined } from "@kriyabot/shared/guards"

declare global {
  interface Window {
    /** Set by the desktop app's preload; absent in a browser. */
    kriyabotDesktop?: DesktopBridge
  }
}

/** The desktop app's bridge when this page runs inside it, else null (a browser, or the server). */
export function desktopBridge(): DesktopBridge | null {
  if (isUndefined(globalThis.window)) return null

  return globalThis.window.kriyabotDesktop ?? null
}

let runnerStatus: DesktopRunnerStatus | null = null
let stopWatching: (() => void) | null = null
const listeners = new Set<() => void>()

const notify = (status: DesktopRunnerStatus) => {
  runnerStatus = status

  for (const listener of listeners) listener()
}

/**
 * Subscribes to the desktop app's runner status (for `useSyncExternalStore`). The first listener
 * starts watching the bridge; the last one to leave stops it.
 */
export function subscribeDesktopRunner(listener: () => void): () => void {
  const runner = desktopBridge()?.runner

  if (!runner) return () => {}

  listeners.add(listener)

  if (!stopWatching) {
    stopWatching = runner.onStatus(notify)
    void runner.status().then(notify)
  }

  return () => {
    listeners.delete(listener)

    if (listeners.size > 0 || !stopWatching) return

    stopWatching()
    stopWatching = null
  }
}

/** The last runner status the desktop app reported, or null (not known yet, or not in the app). */
export function desktopRunnerSnapshot(): DesktopRunnerStatus | null {
  return runnerStatus
}

/** The host and scheme an agents socket connects to. */
export interface AgentSocketTarget {
  host: string
  protocol: "ws" | "wss"
}

/**
 * Kriya's API origin, where other services reach it (webhook URLs): the app's bridge says; the
 * page's own origin is the app's, so it is only the fallback outside the app.
 */
export function apiOrigin(): string {
  // Outside the app (tests) there is neither a bridge nor a page location.
  const fallback = isUndefined(globalThis.location)
    ? "http://localhost"
    : globalThis.location.origin

  return desktopBridge()?.apiOrigin || fallback
}

/**
 * Where the agents sockets connect: Kriya's API host, over `wss` unless it is plain `http` (local
 * development). The page itself is served from the app's own origin, so it cannot be used here.
 */
export function agentSocketTarget(): AgentSocketTarget {
  const url = new URL(apiOrigin())

  return { host: url.host, protocol: url.protocol === "http:" ? "ws" : "wss" }
}
