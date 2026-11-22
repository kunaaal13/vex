import type { CSSProperties } from "react"

/** The collapsed rail is wider than shadcn's 3rem, so bot faces and icons read at a glance. */
export const SIDEBAR_SIZES: CSSProperties & Record<`--${string}`, string> = {
  "--sidebar-width": "16rem",
  "--sidebar-width-icon": "3.75rem",
}

/** The window-sized root the sidebar and the page column sit in. */
export const SHELL_ROOT =
  "h-(--app-height,100svh) min-h-0 bg-app-shell pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
