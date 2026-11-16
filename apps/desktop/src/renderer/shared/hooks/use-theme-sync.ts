import { useEffect } from "react"

import { applyTheme, currentTheme } from "@/shared/lib/theme"

import { useTheme } from "./use-theme"

/** Keeps native chrome and custom colors in sync with the selected theme on every page. */
export function useThemeSync() {
  const { theme } = useTheme()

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
