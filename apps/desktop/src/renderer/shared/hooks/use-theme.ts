import { useSyncExternalStore } from "react"

import { chooseTheme, currentTheme, subscribeTheme } from "@/shared/lib/theme"

/**
 * The current theme and a setter that applies and saves it. Every caller shares one theme, so a
 * component still on "system" never puts the OS scheme back after another picked light or dark.
 */
export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme)

  return { theme, setTheme: chooseTheme }
}
