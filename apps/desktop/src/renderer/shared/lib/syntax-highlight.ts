// Syntax highlighting for chat code blocks: Shiki with the chosen code theme's light and dark pair
// and the JavaScript regex engine (no WASM download). Tokenising runs in a worker thread
// (./syntax-highlight.worker.ts), so a large or still-streaming block cannot hold up the thread
// that draws; where a worker is unavailable it runs here, exactly as it always did.

import { hasKey, isNull, isUndefined } from "@vex/core/shared/guards"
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

/** One code block's theme pair: Shiki's names for its light and its dark theme. */
export type ThemePair = {
  light: string
  dark: string
}

/** A highlighter with `language` and a theme pair loaded. */
interface LoadedHighlighter {
  highlighter: Highlighter
  lang: HighlightLanguage
  themes: ThemePair
}

/** One code block for the worker to tokenise. */
export interface HighlightJob {
  /** Matched against the answer, so a stale answer is never taken for a fresh one. */
  id: number
  code: string
  /** The fence's language as written, resolved to a grammar where it is tokenised. */
  language: string
  themes: ThemePair
}

/** A tokenised block: its dual-theme HTML, or null when Shiki could not produce one. */
export interface TokenisedBlock {
  html: string | null
  /** How long the tokenising itself took, so a streaming block paces itself on the real cost. */
  ms: number
}

/** A tokenised block on its way back to the thread that asked for it. */
export interface HighlightResult extends TokenisedBlock {
  id: number
}

/** Code longer than this renders as plain text; tokenising it would stall the tab. */
export const MAX_HIGHLIGHT_CHARS = 250_000

const MAX_CACHED_BLOCKS = 300

/** Highlighted markup runs several times the size of its code, so the cache is bounded in bytes. */
const MAX_CACHED_CHARS = 4_000_000

const htmlCache = new Map<string, string>()
let cachedChars = 0

/** The last tokenising pass, so a streaming block re-highlights on a budget it can afford. */
let lastHighlightMs = 0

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
 * A highlighter with `language` and the `themes` pair loaded, or null when Shiki cannot load.
 * Never rejects, so a suspended code block falls back to plain text instead of throwing to an
 * error boundary. The promise is cached per theme pair and language so every block that asks
 * shares one highlighter and one grammar load.
 */
function highlighterFor(language: string, themes: ThemePair): Promise<LoadedHighlighter | null> {
  const key = `${themes.light}\u0000${themes.dark}\u0000${language}`
  const cached = languagePromises.get(key)

  if (cached) {
    return cached
  }

  const promise = loadHighlighter()
    .then(async (highlighter) => {
      const lang = await resolveLanguage(language)

      await Promise.all([
        loadThemeByName(highlighter, themes.light),
        loadThemeByName(highlighter, themes.dark),
      ])

      if (lang !== "text") {
        await highlighter.loadLanguage(lang)
      }

      return { highlighter, lang, themes }
    })
    .catch(() => {
      // A grammar chunk that failed to arrive is not an answer worth keeping: the next block
      // retries instead of rendering as plain text for the rest of the session.
      languagePromises.delete(key)

      return null
    })

  languagePromises.set(key, promise)

  return promise
}

/**
 * Dual-theme HTML for one block, with the grammar and themes loaded lazily on first use; dark
 * colours ride on `--shiki-dark` (see chat-markdown.css). Runs in the worker thread and, where
 * there is none, on this one. Never rejects: a block Shiki cannot tokenise stays plain text.
 */
export async function highlightBlock({
  code,
  language,
  themes,
}: HighlightJob): Promise<TokenisedBlock> {
  const loaded = await highlighterFor(language, themes)

  if (isNull(loaded)) {
    return { html: null, ms: 0 }
  }

  const started = performance.now()

  try {
    const html = loaded.highlighter.codeToHtml(code, {
      lang: loaded.lang,
      themes,
      defaultColor: "light",
    })

    return { html, ms: performance.now() - started }
  } catch {
    // A grammar that throws on this text leaves the block as plain text rather than an error.
    return { html: null, ms: performance.now() - started }
  }
}

function cacheKey(language: string, themes: ThemePair, code: string): string {
  return `${themes.light}\u0000${themes.dark}\u0000${language}\u0000${code}`
}

/** Bounded by block count and by bytes, oldest first. */
function remember(key: string, html: string): void {
  const previous = htmlCache.get(key)

  if (!isUndefined(previous)) {
    cachedChars -= previous.length
    htmlCache.delete(key)
  }

  while (htmlCache.size >= MAX_CACHED_BLOCKS || cachedChars + html.length > MAX_CACHED_CHARS) {
    const oldest = htmlCache.keys().next()

    if (oldest.done) break

    cachedChars -= htmlCache.get(oldest.value)?.length ?? 0
    htmlCache.delete(oldest.value)
  }

  htmlCache.set(key, html)
  cachedChars += html.length
}

function publish(key: string, html: string | null): string | null {
  if (!isNull(html)) remember(key, html)

  return html
}

/** One block waiting for, or being tokenised by, the worker thread. */
interface QueuedHighlight {
  job: HighlightJob
  key: string
  /** Its block moved on before this job's turn: its turn is skipped, not tokenised. */
  withdrawn: boolean
  settle: (html: string | null) => void
}

const queue: QueuedHighlight[] = []
let running: { queued: QueuedHighlight; startedAt: number } | null = null
let worker: Worker | null = null

/** Set once a worker cannot start or has failed: this thread tokenises from then on. */
let workerUnusable = false

let nextJobId = 1
let leases = 0
let idleTimer: ReturnType<typeof setTimeout> | null = null

/** The Shiki theme names for a code theme: only the pair, which is all `codeToHtml` reads. */
function themePair(codeTheme: CodeThemeId): ThemePair {
  const { light, dark } = CODE_THEMES[codeTheme]

  return { light, dark }
}

/** Highlighted HTML already in memory for this exact block, or null. */
export function cachedHighlightHtml(
  language: string,
  codeTheme: CodeThemeId,
  code: string,
): string | null {
  return htmlCache.get(cacheKey(language, themePair(codeTheme), code)) ?? null
}

/**
 * Whether a block's tokenising belongs on the worker thread. A hidden page renders nothing and
 * throttles its timers, so it tokenises where the block is drawn instead.
 */
function usesWorker(): boolean {
  if (workerUnusable || typeof Worker === "undefined") return false

  return typeof document === "undefined" || document.visibilityState === "visible"
}

/**
 * Dual-theme HTML for one code block: from the cache at once, from the worker thread once it has
 * tokenised it, or from this thread when there is no worker to use. Never rejects. `signal` lets a
 * block that has moved on withdraw a request still waiting its turn.
 */
export function highlightHtml(
  language: string,
  codeTheme: CodeThemeId,
  code: string,
  signal: AbortSignal,
): Promise<string | null> {
  const themes = themePair(codeTheme)
  const key = cacheKey(language, themes, code)
  const ready = htmlCache.get(key)

  if (!isUndefined(ready)) {
    return Promise.resolve(ready)
  }

  const job: HighlightJob = { id: nextJobId, code, language, themes }

  nextJobId += 1

  if (!usesWorker()) {
    return highlightBlock(job).then(({ html, ms }) => {
      lastHighlightMs = ms

      return publish(key, html)
    })
  }

  return new Promise<string | null>((settle) => {
    let settled = false

    const once = (html: string | null) => {
      if (settled) return

      settled = true
      settle(html)
    }

    const queued: QueuedHighlight = { job, key, withdrawn: false, settle: once }

    signal.addEventListener(
      "abort",
      () => {
        queued.withdrawn = true

        // A job the worker has already started still answers, and its result is worth keeping.
        if (running?.queued !== queued) once(null)
      },
      { once: true },
    )

    queue.push(queued)
    dispatch()
  })
}

/** The worker thread, started on first use; null when this page cannot start one. */
function highlightWorker(): Worker | null {
  if (!isNull(worker)) {
    return worker
  }

  let started: Worker

  try {
    started = new Worker(new URL("./syntax-highlight.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch {
    // A page whose policy or browser refuses workers tokenises here, as it did before.
    workerUnusable = true

    return null
  }

  started.addEventListener("message", onWorkerMessage)
  started.addEventListener("error", fallBackToThisThread)
  started.addEventListener("messageerror", fallBackToThisThread)

  worker = started

  return started
}

/** The next block to tokenise, settling the ones whose blocks moved on while they waited. */
function nextQueued(): QueuedHighlight | null {
  for (;;) {
    const next = queue.shift()

    if (isUndefined(next)) return null

    if (next.withdrawn) {
      next.settle(null)

      continue
    }

    return next
  }
}

/** Sends one block at a time, so a withdrawn block costs nothing instead of a stalled turn. */
function dispatch(): void {
  if (!isNull(running)) return

  const next = nextQueued()

  if (isNull(next)) return

  const target = highlightWorker()

  if (isNull(target)) {
    queue.unshift(next)
    fallBackToThisThread()

    return
  }

  running = { queued: next, startedAt: performance.now() }
  target.postMessage(next.job)
}

function onWorkerMessage(event: MessageEvent<HighlightResult>): void {
  const answered = running
  const { id, html, ms } = event.data

  if (isNull(answered) || answered.queued.job.id !== id) return

  running = null
  // The round trip is what a block waited for, so pacing counts the slower of the two.
  lastHighlightMs = Math.max(ms, performance.now() - answered.startedAt)
  answered.queued.settle(publish(answered.queued.key, html))
  dispatch()
}

/** Every block off the queue and out of the worker's slot. */
function drained(): QueuedHighlight[] {
  const pending: QueuedHighlight[] = []

  if (!isNull(running)) pending.push(running.queued)

  running = null

  for (const queued of queue.splice(0)) pending.push(queued)

  return pending
}

function stopWorker(): void {
  if (isNull(worker)) return

  const stopped = worker

  worker = null
  stopped.terminate()
}

/** Tokenises one block on this thread, for a page that has no worker to hand. */
async function tokeniseHere(queued: QueuedHighlight): Promise<void> {
  const { html, ms } = await highlightBlock(queued.job)

  lastHighlightMs = ms
  queued.settle(publish(queued.key, html))
}

/** A worker that cannot answer is dropped: the blocks it held are tokenised here from now on. */
function fallBackToThisThread(): void {
  workerUnusable = true
  stopWorker()

  for (const queued of drained()) {
    if (queued.withdrawn) {
      queued.settle(null)

      continue
    }

    void tokeniseHere(queued)
  }
}

/**
 * Keeps the highlighting worker alive for as long as this block is mounted. The returned release
 * stops it once the last block has gone, so a chat nobody is reading has no worker to pay for.
 */
export function retainHighlightWorker(): () => void {
  leases += 1

  if (!isNull(idleTimer)) {
    clearTimeout(idleTimer)
    idleTimer = null
  }

  return () => {
    leases -= 1

    if (leases > 0 || isNull(worker)) return

    // A block mounting again in the same commit (React's strict mode) keeps the thread it has.
    idleTimer = setTimeout(() => {
      idleTimer = null

      if (leases > 0) return

      stopWorker()

      for (const queued of drained()) queued.settle(null)
    }, 0)
  }
}

/**
 * How often to re-highlight a code block that is still streaming: every 160ms for short
 * blocks, stretching to once a second at 80k characters, and never more often than a few
 * highlights' worth of the time the last one actually took.
 */
export function streamingHighlightIntervalMs(codeLength: number): number {
  const progress = Math.min(1, Math.max(0, (codeLength - 8_000) / 72_000))

  return Math.round(Math.max(160 + progress * 840, lastHighlightMs * 4))
}
