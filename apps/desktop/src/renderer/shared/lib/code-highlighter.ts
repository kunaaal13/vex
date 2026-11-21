// Code highlighting for chat markdown: @pierre/highlights (WebAssembly) through Words' plugin, in
// the chosen code theme's light and dark pair. The CSS `light-dark()` colours follow the page's
// `color-scheme`, so a light/dark switch needs no re-highlight. Loaded on first use.

import type { Theme } from "@pierre/highlights"
import type { CodeHighlighterPlugin } from "@pierre/words/react"

import { CODE_THEMES, type CodeThemeId } from "./code-theme"

type ThemeModule = Promise<{ default: Theme }>

/** Every theme a code theme names, each its own chunk. */
const THEME_MODULES = {
  "pierre-light": () => import("@pierre/highlights/themes/pierre-light"),
  "pierre-dark": () => import("@pierre/highlights/themes/pierre-dark"),
  "pierre-light-soft": () => import("@pierre/highlights/themes/pierre-light-soft"),
  "pierre-dark-soft": () => import("@pierre/highlights/themes/pierre-dark-soft"),
  "pierre-light-vibrant": () => import("@pierre/highlights/themes/pierre-light-vibrant"),
  "pierre-dark-vibrant": () => import("@pierre/highlights/themes/pierre-dark-vibrant"),
  "pierre-light-protanopia-deuteranopia": () =>
    import("@pierre/highlights/themes/pierre-light-protanopia-deuteranopia"),
  "pierre-dark-protanopia-deuteranopia": () =>
    import("@pierre/highlights/themes/pierre-dark-protanopia-deuteranopia"),
  "github-light": () => import("@pierre/highlights/themes/github-light"),
  "github-dark": () => import("@pierre/highlights/themes/github-dark"),
  "one-light": () => import("@pierre/highlights/themes/one-light"),
  "one-dark-pro": () => import("@pierre/highlights/themes/one-dark-pro"),
  "vitesse-light": () => import("@pierre/highlights/themes/vitesse-light"),
  "vitesse-dark": () => import("@pierre/highlights/themes/vitesse-dark"),
  "catppuccin-latte": () => import("@pierre/highlights/themes/catppuccin-latte"),
  "catppuccin-mocha": () => import("@pierre/highlights/themes/catppuccin-mocha"),
  "rose-pine-dawn": () => import("@pierre/highlights/themes/rose-pine-dawn"),
  "rose-pine-moon": () => import("@pierre/highlights/themes/rose-pine-moon"),
  "everforest-light": () => import("@pierre/highlights/themes/everforest-light"),
  "everforest-dark": () => import("@pierre/highlights/themes/everforest-dark"),
  "gruvbox-light-medium": () => import("@pierre/highlights/themes/gruvbox-light-medium"),
  "gruvbox-dark-medium": () => import("@pierre/highlights/themes/gruvbox-dark-medium"),
  "kanagawa-lotus": () => import("@pierre/highlights/themes/kanagawa-lotus"),
  "kanagawa-wave": () => import("@pierre/highlights/themes/kanagawa-wave"),
  "solarized-light": () => import("@pierre/highlights/themes/solarized-light"),
  "solarized-dark": () => import("@pierre/highlights/themes/solarized-dark"),
  dracula: () => import("@pierre/highlights/themes/dracula"),
  nord: () => import("@pierre/highlights/themes/nord"),
  "tokyo-night": () => import("@pierre/highlights/themes/tokyo-night"),
} satisfies Record<string, () => ThemeModule>

const isThemeName = (name: string): name is keyof typeof THEME_MODULES =>
  Object.hasOwn(THEME_MODULES, name)

/** Whether a theme name has a highlighter theme to load, for checking `CODE_THEMES`. */
export const hasHighlightTheme = (name: string) => isThemeName(name)

function loadTheme(name: string): ThemeModule {
  if (!isThemeName(name)) return Promise.reject(new Error(`No highlighter theme named ${name}`))

  return THEME_MODULES[name]()
}

const loads = new Map<CodeThemeId, Promise<CodeHighlighterPlugin | null>>()
const ready = new Map<CodeThemeId, CodeHighlighterPlugin>()

/** The highlighter for a code theme if it has loaded, so a later block renders highlighted at once. */
export const loadedHighlighter = (theme: CodeThemeId) => ready.get(theme)

/** Loads the highlighter for a code theme once; null if it failed, which a later call retries. */
export function loadHighlighter(theme: CodeThemeId): Promise<CodeHighlighterPlugin | null> {
  const pending = loads.get(theme)

  if (pending) return pending

  const { light, dark } = CODE_THEMES[theme]

  const load = Promise.all([
    import("@pierre/words/highlights"),
    loadTheme(light),
    loadTheme(dark),
  ]).then(
    ([words, lightTheme, darkTheme]) => {
      const plugin = words.createHighlightsPlugin({
        themes: { light: lightTheme.default, dark: darkTheme.default },
        defaultColor: "light-dark()",
      })

      ready.set(theme, plugin)

      return plugin
    },
    () => {
      loads.delete(theme)

      return null
    },
  )

  loads.set(theme, load)

  return load
}
