/**
 * Which screen transition a navigation gets on phones, like an app: a chat or settings page slides
 * in over the list and slides back out, and switching tabs crossfades. Desktop and reduced motion
 * get none.
 */

/** The same boundary as Tailwind's `md:hidden`, including fractional widths. */
export const PHONE_LAYOUT_QUERY = "(width < 48rem)"

/** Top-level pages: phones show the tab bar on these; everything else is a pushed screen. */
export const TAB_PAGES: ReadonlySet<string> = new Set([
  "/",
  "/inbox",
  "/routines",
  "/settings",
  "/bots/gallery",
])

/** The transition types `:active-view-transition-type()` styles in `index.css`. */
export type ScreenTransition = "forward" | "back" | "tab"

const depth = (path: string) => path.split("/").filter(Boolean).length

/** How to move from one path to another: push, pop or swap. */
export function screenTransition(from: string, to: string): ScreenTransition {
  const fromTab = TAB_PAGES.has(from)
  const toTab = TAB_PAGES.has(to)

  if (fromTab && toTab) return "tab"

  if (fromTab) return "forward"

  if (toTab) return "back"

  if (depth(to) > depth(from)) return "forward"

  if (depth(to) < depth(from)) return "back"

  return "tab"
}

/**
 * The router's `defaultViewTransition.types`: a path change on a phone layout animates; a search
 * change (a chat switch in place), a wide screen or reduced motion does not.
 */
export function viewTransitionTypes(change: {
  fromLocation?: { pathname: string }
  toLocation: { pathname: string }
  pathChanged: boolean
}): string[] | false {
  if (!change.fromLocation || !change.pathChanged) return false

  const phone = window.matchMedia(PHONE_LAYOUT_QUERY).matches
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches

  if (!phone || still) return false

  return [screenTransition(change.fromLocation.pathname, change.toLocation.pathname)]
}
