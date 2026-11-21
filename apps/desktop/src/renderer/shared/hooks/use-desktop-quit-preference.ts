import { useEffect, useState } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/** The one answer the page keeps, so the quit dialog's switch and Settings show the same state. */
let asks = true
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/**
 * Whether quitting asks first, and a way to change it. Both the quit dialog's switch and Settings
 * read this, so flipping one moves the other; a browser, which cannot quit the app, reports true.
 */
export function useDesktopQuitPreference(): { asks: boolean; setAsks: (asks: boolean) => void } {
  const [current, setCurrent] = useState(asks)

  useEffect(() => {
    const quit = desktopBridge()?.quit

    if (!quit) return undefined

    const listener = () => setCurrent(asks)

    listeners.add(listener)

    void (async () => {
      const value = await quit.asks().catch(() => null)

      if (value === null) return

      asks = value
      listener()
    })()

    return () => {
      listeners.delete(listener)
    }
  }, [])

  function setAsks(next: boolean): void {
    asks = next
    notify()
    void desktopBridge()?.quit.setAsks(next)
  }

  return { asks: current, setAsks }
}
