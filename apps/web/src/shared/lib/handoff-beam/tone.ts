import { useSyncExternalStore } from "react"

import type { BjorkTone } from "./palette"

const DARK_QUERY = "(prefers-color-scheme: dark)"

/** The app's current tone: an explicit `dark`/`light` class on <html>, else the OS setting. */
function readTone(): BjorkTone {
  const root = document.documentElement

  if (root.classList.contains("dark")) return "dark"

  if (root.classList.contains("light")) return "light"

  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light"
}

function subscribe(onChange: () => void) {
  const media = window.matchMedia(DARK_QUERY)
  const observer = new MutationObserver(onChange)

  media.addEventListener("change", onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })

  return () => {
    media.removeEventListener("change", onChange)
    observer.disconnect()
  }
}

/** The tone to draw in: `tone` when given, else the live theme (dark on the server). */
export function useBjorkTone(tone?: BjorkTone): BjorkTone {
  const live = useSyncExternalStore(subscribe, readTone, () => "dark" as const)

  return tone ?? live
}
