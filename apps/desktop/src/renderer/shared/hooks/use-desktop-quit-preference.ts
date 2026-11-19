import { useEffect, useState } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/**
 * Whether quitting asks first, and a way to change it. Settings owns this so a "Don't ask again"
 * in the quit dialog can be undone; a browser, which cannot quit the app, reports true.
 */
export function useDesktopQuitPreference(): { asks: boolean; setAsks: (asks: boolean) => void } {
  const [asks, setAsksState] = useState(true)

  useEffect(() => {
    void desktopBridge()
      ?.quit.asks()
      .then(setAsksState, () => {})
  }, [])

  function setAsks(next: boolean): void {
    setAsksState(next)
    void desktopBridge()?.quit.setAsks(next)
  }

  return { asks, setAsks }
}
