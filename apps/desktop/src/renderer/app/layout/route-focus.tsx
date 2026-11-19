// A route change moves focus and the window title to the new view, so a keyboard or screen-reader
// user lands on the screen they asked for instead of nowhere.

import { useRouter } from "@tanstack/react-router"
import { useLayoutEffect } from "react"

/** What the window title ends with, so two screens are these two words apart. */
const APP_NAME = "Vex"

/** The shell's outlet: the screen the router swapped in, without the shell around it. */
const VIEW_ROOT = "[data-route-view]"

const VIEW_HEADING = "h1"
const VIEW_FOCUS = "[data-route-focus], main, [role='main']"

/**
 * Where focus stays while a dialog is open. Base UI marks a popup `data-ending-style` for the
 * 200 ms it fades out after closing and only hands focus back when it unmounts, so a dialog that
 * closes with the route change is still in the page while the new screen arrives: it is on its way
 * out, and focus belongs on the screen the person asked for.
 */
const OPEN_DIALOG = ":is([role='dialog'], [role='alertdialog']):not([data-ending-style])"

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

/** Titles the committed view and moves focus there after navigation. */
export function RouteFocus() {
  const router = useRouter()

  useLayoutEffect(() => {
    const updateView = (moveFocus: boolean) => {
      const view = document.querySelector(VIEW_ROOT)

      if (!view) return

      const heading = viewHeading(view)
      const target = heading ?? view.querySelector<HTMLElement>(VIEW_FOCUS)

      document.title = viewTitle(heading?.textContent ?? target?.getAttribute("aria-label"))

      if (!moveFocus || !target || document.activeElement?.closest(OPEN_DIALOG)) return

      target.tabIndex = -1
      target.focus({ preventScroll: true })
    }

    updateView(false)

    return router.subscribe("onRendered", ({ fromLocation, toLocation, pathChanged }) => {
      const previousThread = new URLSearchParams(fromLocation?.searchStr).get("thread")
      const nextThread = new URLSearchParams(toLocation.searchStr).get("thread")
      const navigated = Boolean(fromLocation && (pathChanged || previousThread !== nextThread))

      updateView(navigated)
    })
  }, [router])

  return null
}
