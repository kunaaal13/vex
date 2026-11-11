import { useEffect } from "react"

/**
 * The installed app's icon badge: how many things need the user (Badging API; iOS 16.4+ and
 * Chromium). Zero clears it. Browsers without the API, or a tab that is not installed, ignore it.
 */
export function useAppBadge(count: number): void {
  useEffect(() => {
    if (!("setAppBadge" in navigator)) return

    const done = count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()

    void done.catch(() => undefined)
  }, [count])
}
