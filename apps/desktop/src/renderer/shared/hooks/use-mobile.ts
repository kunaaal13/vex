import { PHONE_LAYOUT_QUERY } from "@/shared/lib/screen-transition"

import { useMediaQuery } from "./use-media-query"

/** Whether the window is phone-width; false while rendering on the server. */
export function useIsMobile(): boolean {
  return useMediaQuery(PHONE_LAYOUT_QUERY)
}
