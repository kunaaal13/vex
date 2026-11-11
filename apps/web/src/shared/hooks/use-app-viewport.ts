import { useEffect } from "react"

/**
 * Keeps the app the height of what is visible. When the on-screen keyboard opens, iOS shrinks only
 * the visual viewport and scrolls the page under it, which hides the composer; this sets
 * `--app-height` to the visible height and pins the page, so the shell (and its composer) end
 * right above the keyboard. Elsewhere the variable simply tracks the window.
 */
export function useAppViewport(): void {
  useEffect(() => {
    const viewport = window.visualViewport

    if (!viewport) return undefined

    const root = document.documentElement

    const update = () => {
      root.style.setProperty("--app-height", `${viewport.height}px`)

      // iOS scrolls the whole page to reveal a focused field; the shell already fits.
      if (window.scrollY !== 0) window.scrollTo(0, 0)
    }

    update()
    viewport.addEventListener("resize", update)
    viewport.addEventListener("scroll", update)

    return () => {
      viewport.removeEventListener("resize", update)
      viewport.removeEventListener("scroll", update)
      root.style.removeProperty("--app-height")
    }
  }, [])
}
