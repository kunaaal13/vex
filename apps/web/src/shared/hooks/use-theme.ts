import { useEffect, useState } from "react"

import { applyTheme, readTheme, saveTheme, type Theme } from "@/shared/lib/theme"

/** The current theme and a setter that applies and saves it. */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(readTheme)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  function setTheme(next: Theme) {
    setThemeState(next)
    saveTheme(next)
  }

  return { theme, setTheme }
}
