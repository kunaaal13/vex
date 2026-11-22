import { z } from "zod"

import { desktopBridge } from "@/shared/lib/desktop"

import { useMediaQuery } from "./use-media-query"
import { useStoredState } from "./use-stored-state"

const SIDEBAR_KEY = "vex-sidebar-collapsed"

// Older builds saved 0 or 1. A missing preference follows the width of the web app.
const SidebarPreference = z
  .union([z.boolean(), z.literal([0, 1]).transform((flag) => flag === 1)])
  .nullable()

/** The shell and its loading frame use the rail on tablets until the user chooses a layout. */
export function useAppSidebar() {
  const tablet = useMediaQuery("(48rem <= width < 64rem)")
  const [preference, setCollapsed] = useStoredState(SIDEBAR_KEY, SidebarPreference, null)
  const collapsed = preference ?? (tablet && desktopBridge() === null)

  return [collapsed, setCollapsed] as const
}
