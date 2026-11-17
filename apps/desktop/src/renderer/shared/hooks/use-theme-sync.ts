import { useEffect } from "react"

import { applyTheme, currentTheme } from "@/shared/lib/theme"

import { useTheme } from "./use-theme"

/**
 * Keeps native chrome and custom colors in sync with the selected theme on every page. With
 * `followSystem`, the window follows the OS instead, which is what the sign-in screen does: there
 * is no account yet, so the saved theme has nothing to apply to.
 */
export function useThemeSync(followSystem = false) {
  const { theme: saved } = useTheme()
  const theme = followSystem ? "system" : saved

  useEffect(() => {
    applyTheme(theme)

    if (theme !== "system") return undefined

    const list = window.matchMedia("(prefers-color-scheme: dark)")
    const follow = () => {
      if (currentTheme() === "system") applyTheme("system")
    }

    list.addEventListener("change", follow)

    return () => list.removeEventListener("change", follow)
  }, [theme])
}
