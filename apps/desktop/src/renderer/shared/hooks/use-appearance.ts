import type { ViewAppearance } from "@vex/core/attachments/html-view-schema"
import { useSyncExternalStore } from "react"

const DARK_QUERY = "(prefers-color-scheme: dark)"

/** Light or dark as the app shows it now: `.light`/`.dark` on <html> win, else the OS. */
function readAppearance(): ViewAppearance {
  const root = document.documentElement

  if (root.classList.contains("dark")) return "dark"

  if (root.classList.contains("light")) return "light"

  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light"
}

/** Whether the app is showing light or dark right now, updating on a theme or OS switch. */
export function useAppearance(): ViewAppearance {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(DARK_QUERY)
      const observer = new MutationObserver(onChange)

      list.addEventListener("change", onChange)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })

      return () => {
        list.removeEventListener("change", onChange)
        observer.disconnect()
      }
    },
    readAppearance,
    () => "light",
  )
}
