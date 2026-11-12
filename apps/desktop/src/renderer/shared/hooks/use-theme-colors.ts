import { useSyncExternalStore } from "react"

import { chooseColors, currentColors, subscribeTheme } from "@/shared/lib/theme"

/** The colour themes of both variants and a setter that applies and saves them. */
export function useThemeColors() {
  const colors = useSyncExternalStore(subscribeTheme, currentColors)

  return { colors, setColors: chooseColors }
}
