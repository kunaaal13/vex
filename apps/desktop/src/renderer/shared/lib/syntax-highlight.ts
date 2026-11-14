// Syntax highlighting for chat code blocks: Shiki with the chosen code theme's light and dark pair and the JavaScript regex engine (no WASM download).

import { hasKey } from "@kriyabot/shared/guards"
import type {
  BundledLanguage,
  BundledTheme,
  bundledLanguages,
  bundledThemes,
  createHighlighter,
} from "shiki"

import { CODE_THEMES, type CodeThemeId, pierreThemeLoader } from "./code-theme"

type Highlighter = Awaited<ReturnType<typeof createHighlighter>>

type HighlightLanguage = BundledLanguage | "text"

/** A highlighter plus the language and the code theme's pair it has loaded. */
export interface LoadedHighlighter {
  highlighter: Highlighter
  lang: HighlightLanguage
  themes: { light: string; dark: string }
}

/** Code longer than this renders as plain text; tokenising it would stall the tab. */
export const MAX_HIGHLIGHT_CHARS = 250_000

const MAX_CACHED_BLOCKS = 300
const htmlCache = new Map<string, string>()

const languagePromises = new Map<string, Promise<LoadedHighlighter | null>>()
let highlighterPromise: Promise<Highlighter> | null = null

function loadHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= Promise.all([import("shiki"), import("shiki/engine/javascript")]).then(
    ([shiki, engine]) =>
      shiki.createHighlighter({
        themes: [],
        langs: [],
        engine: engine.createJavaScriptRegexEngine(),
      }),
  )

  return highlighterPromise
}

function isBundledLanguage(
  language: string,
  bundled: typeof bundledLanguages,
): language is BundledLanguage {
  return hasKey(bundled, language)
}

// Shiki's id for a fence language, or "text" when Shiki has no grammar for it.
async function resolveLanguage(language: string): Promise<HighlightLanguage> {
  const { bundledLanguages } = await import("shiki")
  const normalised = language.toLowerCase()

  // Shiki has no gitignore grammar; ini reads close enough.
  if (normalised === "gitignore") {
    return "ini"
  }

  return isBundledLanguage(normalised, bundledLanguages) ? normalised : "text"
}

function isBundledTheme(name: string, bundled: typeof bundledThemes): name is BundledTheme {
  return hasKey(bundled, name)
}

/** Loads one theme by name: Pierre's from `@pierre/theme`, any other from Shiki's bundle. */
async function loadThemeByName(highlighter: Highlighter, name: string): Promise<void> {
  if (highlighter.getLoadedThemes().includes(name)) return

  const pierre = pierreThemeLoader(name)

  if (pierre) {
    const theme = (await pierre()).default

    // The JSON says "light" or "dark" as a plain string; Shiki wants the literal.
    await highlighter.loadTheme({ ...theme, type: theme.type === "light" ? "light" : "dark" })

    return
  }

  const { bundledThemes } = await import("shiki")

  if (isBundledTheme(name, bundledThemes)) await highlighter.loadTheme(bundledThemes[name])
}

/**
 * A highlighter with `language` and the `codeTheme` pair loaded, or null when Shiki cannot load.
 * Never rejects, so a suspended code block falls back to plain text instead of throwing to an
 * error boundary. The promise is cached per theme and language so `use()` sees the same object
 * on every render.
 */
export function highlighterFor(
  language: string,
  codeTheme: CodeThemeId,
): Promise<LoadedHighlighter | null> {
  const key = `${codeTheme}\u0000${language}`
  const cached = languagePromises.get(key)

  if (cached) {
    return cached
  }

  const { light, dark } = CODE_THEMES[codeTheme]

  const promise = loadHighlighter()
    .then(async (highlighter) => {
      const lang = await resolveLanguage(language)

      await Promise.all([loadThemeByName(highlighter, light), loadThemeByName(highlighter, dark)])

      if (lang !== "text") {
        await highlighter.loadLanguage(lang)
      }

      return { highlighter, lang, themes: { light, dark } }
    })
    .catch(() => null)

  languagePromises.set(key, promise)

  return promise
}

/** Dual-theme HTML for `code`; dark colours ride on `--shiki-dark` (see chat-markdown.css). */
export function highlightToHtml(
  { highlighter, lang, themes }: LoadedHighlighter,
  code: string,
): string {
  const key = `${themes.light}\u0000${themes.dark}\u0000${lang}\u0000${code}`
  const cached = htmlCache.get(key)

  if (cached) {
    return cached
  }

  const html = highlighter.codeToHtml(code, { lang, themes, defaultColor: "light" })

  if (htmlCache.size >= MAX_CACHED_BLOCKS) {
    const oldest = htmlCache.keys().next()

    if (!oldest.done) {
      htmlCache.delete(oldest.value)
    }
  }

  htmlCache.set(key, html)

  return html
}

/**
 * How often to re-highlight a code block that is still streaming: every 160ms for short
 * blocks, stretching to once a second at 80k characters.
 */
export function streamingHighlightIntervalMs(codeLength: number): number {
  const progress = Math.min(1, Math.max(0, (codeLength - 8_000) / 72_000))

  return Math.round(160 + progress * 840)
}
