import type { CSSProperties } from "react"
import { z } from "zod"

/**
 * What the shell's frame is made of: the window-sized root, the sidebar's sizing tokens, and where the
 * sidebar's collapsed state is kept. The running shell and the placeholder that paints while the
 * session read is in flight both read this, so the window is the same shape before and after.
 */

/** Expanded sidebar width and the legacy icon token; closed navigation is fully off-canvas. */
export const SIDEBAR_SIZES: CSSProperties & Record<`--${string}`, string> = {
  "--sidebar-width": "16rem",
  "--sidebar-width-icon": "3.75rem",
}

/** The window-sized root the sidebar and the page column sit in. */
export const SHELL_ROOT =
  "h-(--app-height,100svh) min-h-0 bg-app-shell pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"

/** The workspace stays edge-to-edge in both sidebar states, without an inset perimeter frame. */
export const FLAT_CONTENT = "md:m-0! md:rounded-none! md:border-0! md:shadow-none!"

/** The localStorage key the sidebar's collapsed state lives under. */
export const SIDEBAR_KEY = "vex-sidebar-collapsed"

/**
 * Whether the sidebar was left collapsed. Saved as JSON `true`/`false`; older builds wrote "1"/"0",
 * which parse as numbers and still read back the same way.
 */
export const SidebarCollapsed = z.union([
  z.boolean(),
  z.literal([0, 1]).transform((flag) => flag === 1),
])
