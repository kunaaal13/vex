import type { DesktopUpdate } from "@vex/core/protocol/desktop"
import { useSyncExternalStore } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

let readyUpdate: DesktopUpdate | null = null

const snapshot = () => readyUpdate
const serverSnapshot = () => null

/** Quits the app the usual way and relaunches it updated. */
const restart = () => {
  void desktopBridge()?.update.restart()
}

/** Watches the desktop app for a downloaded update; asks once for one that is already waiting. */
function subscribe(listener: () => void): () => void {
  const bridge = desktopBridge()?.update

  if (!bridge) return () => {}

  const take = (update: DesktopUpdate | null) => {
    if (!update) return

    readyUpdate = update
    listener()
  }

  // A failed ask just means no update shows until the next one downloads.
  void bridge.ready().then(take, () => {})

  return bridge.onReady(take)
}

/**
 * The desktop app's downloaded update (null in a browser, or with none waiting) and `restart`,
 * which quits the app the usual way and relaunches it updated.
 */
export function useDesktopUpdate(): { update: DesktopUpdate | null; restart: () => void } {
  const update = useSyncExternalStore(subscribe, snapshot, serverSnapshot)

  return { update, restart }
}
