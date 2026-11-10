// Syntax highlighting for chat code blocks, after synara apps/web/src/lib/syntaxHighlighting.ts.
// Synara reaches Shiki through @pierre/diffs; Kriyabot uses Shiki directly with the same
// github-light / github-dark themes and the JavaScript regex engine (no WASM download).
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { hasKey } from "@kriyabot/shared/guards"
import type { BundledLanguage, createHighlighter } from "shiki"

type Highlighter = Awaited<ReturnType<typeof createHighlighter>>
type HighlightLanguage = BundledLanguage | "text"

/** A highlighter plus the Shiki language id it has loaded for one fence language. */
export interface LoadedHighlighter {
  highlighter: Highlighter
  lang: HighlightLanguage
}

const THEMES = { light: "github-light", dark: "github-dark" } as const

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
        themes: [THEMES.light, THEMES.dark],
        langs: [],
        engine: engine.createJavaScriptRegexEngine(),
      }),
  )

  return highlighterPromise
}

function isBundledLanguage(
  language: string,
  bundled: Record<string, unknown>,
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

/**
 * A highlighter with `language` loaded, or null when Shiki cannot load. Never rejects, so a
 * suspended code block falls back to plain text instead of throwing to an error boundary.
 * The promise is cached per language so `use()` sees the same object on every render.
 */
export function highlighterFor(language: string): Promise<LoadedHighlighter | null> {
  const cached = languagePromises.get(language)

  if (cached) {
    return cached
  }

  const promise = loadHighlighter()
    .then(async (highlighter) => {
      const lang = await resolveLanguage(language)

      if (lang !== "text") {
        await highlighter.loadLanguage(lang)
      }

      return { highlighter, lang }
    })
    .catch(() => null)

  languagePromises.set(language, promise)

  return promise
}

/** Dual-theme HTML for `code`; dark colours ride on `--shiki-dark` (see chat-markdown.css). */
export function highlightToHtml({ highlighter, lang }: LoadedHighlighter, code: string): string {
  const key = `${lang}\u0000${code}`

  const cached = htmlCache.get(key)

  if (cached) {
    return cached
  }

  const html = highlighter.codeToHtml(code, { lang, themes: THEMES, defaultColor: "light" })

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
 * blocks, stretching to once a second at 80k characters (synara streamingCodeHighlightIntervalMs).
 */
export function streamingHighlightIntervalMs(codeLength: number): number {
  const progress = Math.min(1, Math.max(0, (codeLength - 8_000) / 72_000))

  return Math.round(160 + progress * 840)
}
