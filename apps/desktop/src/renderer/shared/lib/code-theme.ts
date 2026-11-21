// The code theme: which syntax colours diffs and chat code blocks use, a light and a dark pair
// chosen in Settings → Appearance. Per device, like the app theme.

import { readWithLegacy } from "./legacy-keys"

/** One code theme: a name, and the Shiki theme for each scheme. */
export interface CodeTheme {
  name: string
  light: string
  dark: string
}

/** The pairs to choose from: Pierre's own (from `@pierre/theme`), then popular Shiki themes. */
export const CODE_THEMES = {
  pierre: { name: "Pierre", light: "pierre-light", dark: "pierre-dark" },
  "pierre-soft": { name: "Pierre Soft", light: "pierre-light-soft", dark: "pierre-dark-soft" },
  "pierre-vibrant": {
    name: "Pierre Vibrant",
    light: "pierre-light-vibrant",
    dark: "pierre-dark-vibrant",
  },
  "pierre-colorblind": {
    name: "Pierre (red-green safe)",
    light: "pierre-light-protanopia-deuteranopia",
    dark: "pierre-dark-protanopia-deuteranopia",
  },
  github: { name: "GitHub", light: "github-light", dark: "github-dark" },
  one: { name: "One", light: "one-light", dark: "one-dark-pro" },
  vitesse: { name: "Vitesse", light: "vitesse-light", dark: "vitesse-dark" },
  catppuccin: { name: "Catppuccin", light: "catppuccin-latte", dark: "catppuccin-mocha" },
  "rose-pine": { name: "Rosé Pine", light: "rose-pine-dawn", dark: "rose-pine-moon" },
  everforest: { name: "Everforest", light: "everforest-light", dark: "everforest-dark" },
  gruvbox: { name: "Gruvbox", light: "gruvbox-light-medium", dark: "gruvbox-dark-medium" },
  kanagawa: { name: "Kanagawa", light: "kanagawa-lotus", dark: "kanagawa-wave" },
  solarized: { name: "Solarized", light: "solarized-light", dark: "solarized-dark" },
  // Dark-only schemes: the scheme's own theme in dark, and a neutral light theme beside it.
  dracula: { name: "Dracula", light: "github-light", dark: "dracula" },
  nord: { name: "Nord", light: "github-light", dark: "nord" },
  "tokyo-night": { name: "Tokyo Night", light: "github-light", dark: "tokyo-night" },
} satisfies Record<string, CodeTheme>

export type CodeThemeId = keyof typeof CODE_THEMES

export const DEFAULT_CODE_THEME: CodeThemeId = "pierre"

const STORAGE_KEY = "vex-code-theme"

const isCodeThemeId = (value: string | null): value is CodeThemeId =>
  value !== null && Object.hasOwn(CODE_THEMES, value)

/** The saved code theme, or the default; blocked storage reads as the default. */
function readCodeTheme(): CodeThemeId {
  try {
    const saved = readWithLegacy(STORAGE_KEY, localStorage)

    return isCodeThemeId(saved) ? saved : DEFAULT_CODE_THEME
  } catch {
    return DEFAULT_CODE_THEME
  }
}

let current: CodeThemeId | null = null

const listeners = new Set<() => void>()

/** The shared code theme; read from storage on first use. */
export function currentCodeTheme(): CodeThemeId {
  current ??= readCodeTheme()

  return current
}

/** Calls `listener` whenever the code theme changes; returns the unsubscribe. */
export function subscribeCodeTheme(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

/** Sets and saves the code theme, and tells every subscriber. */
export function chooseCodeTheme(theme: CodeThemeId): void {
  current = theme

  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Storage blocked (private window): the choice lasts this visit only.
  }

  for (const listener of listeners) listener()
}

/** Pierre's themes ship as their own modules; every other name is a Shiki bundled theme. */
const PIERRE_THEMES = {
  "pierre-light": () => import("@pierre/theme/themes/pierre-light.json"),
  "pierre-dark": () => import("@pierre/theme/themes/pierre-dark.json"),
  "pierre-light-soft": () => import("@pierre/theme/themes/pierre-light-soft.json"),
  "pierre-dark-soft": () => import("@pierre/theme/themes/pierre-dark-soft.json"),
  "pierre-light-vibrant": () => import("@pierre/theme/themes/pierre-light-vibrant.json"),
  "pierre-dark-vibrant": () => import("@pierre/theme/themes/pierre-dark-vibrant.json"),
  "pierre-light-protanopia-deuteranopia": () =>
    import("@pierre/theme/themes/pierre-light-protanopia-deuteranopia.json"),
  "pierre-dark-protanopia-deuteranopia": () =>
    import("@pierre/theme/themes/pierre-dark-protanopia-deuteranopia.json"),
} satisfies Record<string, () => Promise<{ default: { name: string } }>>

type PierreThemeName = keyof typeof PIERRE_THEMES

const isPierreTheme = (name: string): name is PierreThemeName => Object.hasOwn(PIERRE_THEMES, name)

/** The loader of a Pierre theme by its Shiki name, or null for a Shiki bundled theme. */
export function pierreThemeLoader(name: string) {
  return isPierreTheme(name) ? PIERRE_THEMES[name] : null
}

/** Every Pierre theme name, for registering them with the diff viewer once. */
export const PIERRE_THEME_NAMES = Object.keys(PIERRE_THEMES).filter(isPierreTheme)
