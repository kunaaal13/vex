import { useEffect, useState } from "react"

/** The user's colour scheme: follow the OS, or force light or dark. */
export type Theme = "system" | "light" | "dark"

export const THEMES: readonly Theme[] = ["system", "light", "dark"]

/** Each theme's name as the UI shows it. */
export const THEME_NAMES: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" }

const STORAGE_KEY = "kriyabot-theme"

const isTheme = (value: unknown): value is Theme => THEMES.some((theme) => theme === value)

/** The saved theme; "system" when none is saved or storage is unavailable. */
export function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)

    return isTheme(saved) ? saved : "system"
  } catch {
    return "system"
  }
}

/** Puts the theme on <html>: `.light` or `.dark` override the OS; neither follows it. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement

  root.classList.toggle("light", theme === "light")
  root.classList.toggle("dark", theme === "dark")
}

/**
 * Runs in <head> before the page paints, so a saved theme never flashes the other one first.
 * Kept tiny and dependency-free; mirrors `readTheme` and `applyTheme`.
 */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem("${STORAGE_KEY}");if(t==="light"||t==="dark")document.documentElement.classList.add(t)}catch(e){}`

/** The current theme and a setter that applies and saves it. */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(readTheme)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  function setTheme(next: Theme) {
    setThemeState(next)

    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Storage blocked (private window): the choice lasts this visit only.
    }
  }

  return { theme, setTheme }
}
