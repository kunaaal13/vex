import { useEffect, useSyncExternalStore } from "react"

import { applyTheme, chooseTheme, currentTheme, subscribeTheme } from "@/shared/lib/theme"

/**
 * The current theme and a setter that applies and saves it. Every caller shares one theme, so a
 * component still on "system" never puts the OS scheme back after another picked light or dark.
 */
export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme)

  useEffect(() => {
    applyTheme(theme)

    if (theme !== "system") return undefined

    // Following the OS: its switch moves the chrome colour and the app icon too.
    const list = window.matchMedia("(prefers-color-scheme: dark)")

    const follow = () => {
      if (currentTheme() === "system") applyTheme("system")
    }

    list.addEventListener("change", follow)

    return () => list.removeEventListener("change", follow)
  }, [theme])

  return { theme, setTheme: chooseTheme }
}
