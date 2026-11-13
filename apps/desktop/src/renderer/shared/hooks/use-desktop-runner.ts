import type { DesktopBridge, DesktopRunnerStatus } from "@kriyabot/protocol/desktop"
import { useSyncExternalStore } from "react"

import { desktopBridge, desktopRunnerSnapshot, subscribeDesktopRunner } from "@/shared/lib/desktop"

const noSubscription = () => () => {}
const serverRunner = () => null

/** The bridge's runner API, read on the client only so the server render and hydration agree. */
const clientRunner = (): DesktopBridge["runner"] | null => desktopBridge()?.runner ?? null

/** The built-in runner's bridge (null in a browser) and its status (null until known). */
export interface DesktopRunnerState {
  runner: DesktopBridge["runner"] | null
  status: DesktopRunnerStatus | null
}

/**
 * The desktop app's built-in runner, live: its bridge (null in a browser) and its status (null
 * until known).
 */
export function useDesktopRunner(): DesktopRunnerState {
  const runner = useSyncExternalStore(noSubscription, clientRunner, serverRunner)
  const status = useSyncExternalStore(subscribeDesktopRunner, desktopRunnerSnapshot, serverRunner)

  return { runner, status }
}
