import type { BjorkTone } from "./palette"

const DARK_QUERY = "(prefers-color-scheme: dark)"

/** The app's current tone: an explicit `dark`/`light` class on <html>, else the OS setting. */
export function readTone(): BjorkTone {
  const root = document.documentElement

  if (root.classList.contains("dark")) return "dark"

  if (root.classList.contains("light")) return "light"

  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light"
}

/** Calls `onChange` when the theme class on <html> or the OS colour scheme changes. */
export function subscribeTone(onChange: () => void): () => void {
  const media = window.matchMedia(DARK_QUERY)

  const observer = new MutationObserver(onChange)

  media.addEventListener("change", onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })

  return () => {
    media.removeEventListener("change", onChange)
    observer.disconnect()
  }
}
