import { useMediaQuery } from "./use-media-query"

/** Below this width the sidebar becomes a sheet. */
const MOBILE_BREAKPOINT = 768

/** Whether the window is phone-width; false while rendering on the server. */
export function useIsMobile(): boolean {
  return useMediaQuery(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
}
