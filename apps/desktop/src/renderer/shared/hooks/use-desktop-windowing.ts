import { useEffect, useState } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/** Window the desktop transcript only while native accessibility is known to be off. */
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
      setAllowed(enabled === false)
    })

    void bridge.read().then(
      (enabled) => {
        if (live && !changed) setAllowed(enabled === false)
      },
      () => {},
    )

    return () => {
      live = false
      unsubscribe()
    }
  }, [bridge])

  return { available: Boolean(bridge), allowed }
}
