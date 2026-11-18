// A route change moves focus and the window title to the new view, so a keyboard or screen-reader
// user lands on the screen they asked for instead of nowhere.

import { useRouterState } from "@tanstack/react-router"
import { useEffect, useRef } from "react"

/** What the window title ends with, so two screens are these two words apart. */
const APP_NAME = "Vex"

/** The shell's outlet: the screen the router swapped in, without the shell around it. */
const VIEW_ROOT = "[data-route-view]"

const VIEW_HEADING = "h1"
const VIEW_MAIN = "main, [role='main']"

/**
 * Where focus stays while a dialog is open. Base UI marks a popup `data-ending-style` for the
 * 200 ms it fades out after closing and only hands focus back when it unmounts, so a dialog that
 * closes with the route change is still in the page while the new screen arrives: it is on its way
 * out, and focus belongs on the screen the person asked for.
 */
const OPEN_DIALOG = "[role='dialog']:not([data-ending-style])"

/** The window title for a view: its heading, then the app. */
export function viewTitle(heading: string | null | undefined): string {
  const text = heading?.trim()

  return text ? `${text} · ${APP_NAME}` : APP_NAME
}

/**
 * The heading that names a view: its first one outside a navigation landmark, where the breadcrumb
 * and the tab row live. A view whose only heading sits in its own app bar (a chat's bot name) falls
 * back to that one, since it is the most its screen says about itself.
 */
function viewHeading(view: Element): HTMLElement | null {
  let first: HTMLElement | null = null

  for (const heading of view.querySelectorAll<HTMLElement>(VIEW_HEADING)) {
    if (!heading.closest("nav")) return heading

    first ??= heading
  }

  return first
}

/**
 * On each route change after the first paint, retitles the window from the view's heading and
 * focuses that heading, or the view's `main` landmark when it has none. Mount once inside the
 * router, beside the app shell's outlet.
 */
export function RouteFocus() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const seen = useRef(pathname)

  useEffect(() => {
    let second = 0

    const move = () => {
      const view = document.querySelector(VIEW_ROOT) ?? document.body
      const heading = viewHeading(view)
      const target = heading ?? view.querySelector<HTMLElement>(VIEW_MAIN)

      document.title = viewTitle(heading?.textContent)

      if (!target) return

      // A dialog that stays open outlives the route change; pulling focus out of it would leave the
      // person outside the modal they are still filling in.
      if (document.activeElement?.closest(OPEN_DIALOG)) return

      target.tabIndex = -1
      // Scroll restoration already put the view where it belongs; focus must not move it again.
      target.focus({ preventScroll: true })
    }

    // The router reports the new path a commit before the outlet swaps in the new screen, so the
    // landmark is read two frames on, when it is the one a person sees.
    if (pathname !== seen.current) {
      seen.current = pathname
      second = requestAnimationFrame(() => {
        second = requestAnimationFrame(move)
      })
    }

    return () => cancelAnimationFrame(second)
  }, [pathname])

  return null
}
