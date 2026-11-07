import { useSyncExternalStore } from "react"

/** Below this width the sidebar becomes a sheet. */
const MOBILE_BREAKPOINT = 768

const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(QUERY)

  query.addEventListener("change", onChange)

  return () => query.removeEventListener("change", onChange)
}

/** Whether the window is phone-width; false while rendering on the server. */
export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  )
}
