import { useEffect, useState } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/**
 * Window the transcript only while native accessibility is known to be off: a screen reader needs
 * every row mounted. Only macOS reports that state (`main/ipc.ts`), so elsewhere — Windows, Linux,
 * the web app — the transcript stays whole, and trimming alone keeps a long chat light.
 */
export function useDesktopWindowing() {
  const desktop = desktopBridge()
  const bridge = desktop?.platform === "darwin" ? desktop.accessibility : undefined
  const [allowed, setAllowed] = useState(false)

  useEffect(() => {
    if (!bridge) return undefined

    let live = true
    let changed = false
    const unsubscribe = bridge.onChange((enabled) => {
      changed = true
      setAllowed(!enabled)
    })

    void (async () => {
      // An unanswered read leaves the transcript whole.
      const enabled = await bridge.read().catch(() => null)

      if (live && !changed && enabled !== null) setAllowed(!enabled)
    })()

    return () => {
      live = false
      unsubscribe()
    }
  }, [bridge])

  return { available: Boolean(bridge), allowed }
}
