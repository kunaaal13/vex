import { useRouter } from "@tanstack/react-router"
import { useEffect } from "react"

import { desktopBridge } from "@/shared/lib/desktop"

/** Follows the app's requests to show a page (a clicked notification, an invite link). */
export function useDesktopNavigation(): void {
  const router = useRouter()

  useEffect(() => {
    const bridge = desktopBridge()

    // Not inside the app (tests): nothing asks.
    if (!bridge) return () => {}

    return bridge.onNavigate((path) => router.history.push(path))
  }, [router])
}
