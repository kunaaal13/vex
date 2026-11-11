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

/** The browser and installed-app chrome colour for each scheme (the app's background). */
const CHROME_COLOR = { light: "#ffffff", dark: "#101010" }

/**
 * Puts the theme on <html>: `.light` or `.dark` override the OS; neither follows it. The
 * `theme-color` meta follows too, so the installed app's title bar matches.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement

  root.classList.toggle("light", theme === "light")
  root.classList.toggle("dark", theme === "dark")

  const dark =
    theme === "dark" ||
    (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)

  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? CHROME_COLOR.dark : CHROME_COLOR.light)
}

/**
 * Runs in <head> before the page paints, so a saved theme never flashes the other one first.
 * Kept tiny and dependency-free; mirrors `readTheme` and `applyTheme`.
 */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem("${STORAGE_KEY}");if(t==="light"||t==="dark")document.documentElement.classList.add(t);var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);addEventListener("DOMContentLoaded",function(){var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",d?"${CHROME_COLOR.dark}":"${CHROME_COLOR.light}")})}catch(e){}`

/** Saves the theme for the next visit; blocked storage keeps it for this visit only. */
export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Storage blocked (private window): the choice lasts this visit only.
  }
}
