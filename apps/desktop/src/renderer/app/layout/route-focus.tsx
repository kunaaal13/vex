// A route change moves focus and the window title to the new view, so a keyboard or screen-reader
// user lands on the screen they asked for instead of nowhere.

import { useRouterState } from "@tanstack/react-router"
import { useEffect, useRef } from "react"

/** What the window title ends with, so two screens are these two words apart. */
const APP_NAME = "Vex"

const VIEW_HEADING = "h1"
const VIEW_MAIN = "main, [role='main']"

/** The window title for a view: its heading, then the app. */
export function viewTitle(heading: string | null | undefined): string {
  const text = heading?.trim()

  return text ? `${text} · ${APP_NAME}` : APP_NAME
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
      const heading = document.querySelector<HTMLElement>(VIEW_HEADING)
      const target = heading ?? document.querySelector<HTMLElement>(VIEW_MAIN)

      document.title = viewTitle(heading?.textContent)

      if (!target) return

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
