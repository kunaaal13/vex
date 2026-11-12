import { desktopBridge } from "./desktop"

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

/**
 * Puts the theme on <html>: `.light` or `.dark` override the OS; neither follows it. The desktop
 * app's window chrome (title bar, traffic lights, background) follows too.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement

  root.classList.toggle("light", theme === "light")
  root.classList.toggle("dark", theme === "dark")
  void desktopBridge()?.setTheme(theme)
}

/** Saves the theme for the next visit; blocked storage keeps it for this visit only. */
export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Storage blocked (private window): the choice lasts this visit only.
  }
}

/** The theme every part of the page shares; read from storage on first use. */
let current: Theme | null = null

const listeners = new Set<() => void>()

/** The shared theme. */
export function currentTheme(): Theme {
  current ??= readTheme()

  return current
}

/** Calls `listener` whenever the shared theme changes; returns the unsubscribe. */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

/** Sets, applies and saves the shared theme, and tells every subscriber. */
export function chooseTheme(theme: Theme): void {
  current = theme
  saveTheme(theme)
  applyTheme(theme)

  for (const listener of listeners) listener()
}
