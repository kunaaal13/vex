import { useEffect, useState } from "react"

import { applyTheme, readTheme, saveTheme, type Theme } from "@/shared/lib/theme"

/** The current theme and a setter that applies and saves it. */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(readTheme)

  useEffect(() => {
    applyTheme(theme)

    if (theme !== "system") return undefined

    // Following the OS: its switch moves the chrome colour and the app icon too.
    const list = window.matchMedia("(prefers-color-scheme: dark)")
    const follow = () => applyTheme("system")

    list.addEventListener("change", follow)

    return () => list.removeEventListener("change", follow)
  }, [theme])

  function setTheme(next: Theme) {
    setThemeState(next)
    saveTheme(next)
  }

  return { theme, setTheme }
}
