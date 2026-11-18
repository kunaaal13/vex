import { desktopBridge } from "./desktop"
import { readWithLegacy } from "./legacy-keys"
import {
  deriveVariables,
  parseThemeColors,
  presetColors,
  type ThemeColors,
  type ThemeVariant,
  themeVariables,
} from "./theme-tokens"

/** The user's colour scheme: follow the OS, or force light or dark. */
export type Theme = "system" | "light" | "dark"

export const THEMES: readonly Theme[] = ["system", "light", "dark"]

/** Each theme's name as the UI shows it. */
export const THEME_NAMES: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" }

const STORAGE_KEY = "vex-theme"

const isTheme = (value: unknown): value is Theme => THEMES.some((theme) => theme === value)

/** The saved theme; "system" when none is saved or storage is unavailable. */
export function readTheme(): Theme {
  try {
    const saved = readWithLegacy(STORAGE_KEY, localStorage)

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
  applyColors(currentColors(), shownVariant(theme))
}

/**
 * The variant on screen: the chosen one, or the OS's under "system". `osPrefersDark` is the OS's
 * answer, defaulted to the one the page reads, so a test can resolve both paths without a browser.
 */
export function shownVariant(
  theme: Theme,
  osPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches,
): ThemeVariant {
  if (theme !== "system") return theme

  return osPrefersDark ? "dark" : "light"
}

/** Every token this theme system writes, so a theme change can clear the ones it does not. */
const OWNED_VARIABLES = Object.keys(deriveVariables(presetColors("kriyabot", "light"), "light"))

/** Puts a variant's colour tokens on <html>; Vex's own look leaves the stylesheet's. */
function applyColors(colors: ThemeColors, variant: ThemeVariant): void {
  const style = document.documentElement.style
  const variables = themeVariables(colors[variant], variant)

  for (const name of OWNED_VARIABLES) style.removeProperty(name)

  cacheVariables(colors)

  if (!variables) return

  for (const [name, value] of Object.entries(variables)) style.setProperty(name, value)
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

const COLORS_KEY = "vex-theme-colors"

/**
 * Each variant's resolved tokens, for `public/theme-boot.js` to apply before the first paint. The
 * version in the name is the token set it was written for, so a cache from an older set is ignored
 * rather than painted: it would carry names this build no longer sets or reads.
 */
const VARIABLES_KEY = "vex-theme-variables-v4"

/** Refresh the boot cache on launch too, including when upgrading from an older token set. */
function cacheVariables(next: ThemeColors): void {
  try {
    localStorage.setItem(
      VARIABLES_KEY,
      JSON.stringify({
        light: themeVariables(next.light, "light"),
        dark: themeVariables(next.dark, "dark"),
      }),
    )
  } catch {
    // Storage blocked: the colours last this visit only.
  }
}

/** The colour themes every part of the page shares; read from storage on first use. */
let colors: ThemeColors | null = null

/** The shared colour themes (both variants). */
export function currentColors(): ThemeColors {
  if (colors) return colors

  try {
    colors = parseThemeColors(readWithLegacy(COLORS_KEY, localStorage))
  } catch {
    colors = parseThemeColors(null)
  }

  return colors
}

/** Sets, applies and saves the colour themes, and tells every subscriber. */
export function chooseColors(next: ThemeColors): void {
  colors = next

  try {
    localStorage.setItem(COLORS_KEY, JSON.stringify(next))
  } catch {
    // Storage blocked: the colours last this visit only.
  }

  applyColors(next, shownVariant(currentTheme()))

  for (const listener of listeners) listener()
}
