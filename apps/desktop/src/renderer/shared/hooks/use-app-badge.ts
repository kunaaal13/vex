import { useEffect } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/** The app's dock badge: how many things need the user. Zero clears it. */
export function useAppBadge(count: number): void {
  useEffect(() => {
    void desktopBridge()?.setBadge({ count })
  }, [count])
}
