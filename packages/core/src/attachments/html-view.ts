import {
  type HtmlView,
  MAX_VIEW_BYTES,
  MAX_VIEW_TITLE,
  type ViewPreview,
} from "@vex/core/attachments/html-view-schema"
import { errorMessage } from "@vex/core/utils/errors"
import { isObject, isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"
import { parse } from "acorn"

import { formatBytes } from "./kinds"
import { VIEW_LIBRARY_SCRIPTS } from "./view-frame"

/** Views bots render with `render_html`: checking one before it goes on the chat. Pure. */

/** A C0 control character or DEL, which a title shown in the chat must not carry. */
const isControl = (char: string): boolean => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127

/** Control characters out, whitespace runs folded, at most `MAX_VIEW_TITLE` characters. */
function cleanTitle(value: string): string {
  return Array.from(value, (char) => (isControl(char) ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_VIEW_TITLE)
}

/** Inline `<script>` blocks that hold JavaScript (no `src`, no JSON or template type). */
const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi

/** Script types the browser runs; anything else (JSON, templates) is data. */
const isJavaScript = (attributes: string) => {
  const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1]?.toLowerCase()

  return !type || type === "module" || type.endsWith("javascript")
}

/**
 * Why the view's inline script would not run, or null. A syntax error leaves a blank chart in the
 * chat with nothing telling the bot, so it is refused here with the line and column to fix.
 */
function scriptError(html: string): string | null {
  const scripts = [...html.matchAll(INLINE_SCRIPT)].filter(
    ([, attributes = ""]) => !/\bsrc\s*=/i.test(attributes) && isJavaScript(attributes),
  )

  for (const [index, [, attributes = "", code = ""]] of scripts.entries()) {
    try {
      parse(code, {
        ecmaVersion: "latest",
        sourceType: /\btype\s*=\s*["']?module/i.test(attributes) ? "module" : "script",
      })
    } catch (cause) {
      return `Inline script ${index + 1} of ${scripts.length} has a syntax error and would not run: ${errorMessage(cause, "unreadable")}. Line and column count from the start of that script. Fix it and publish again.`
    }
  }

  return null
}

/** A `<script>` tag's `src`. */
const SCRIPT_SRC = /<script\b[^>]*?[\s"'/]src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

/**
 * Why a `<script src>` in the view would be blocked, or null. The view's policy allows only the
 * pinned library URLs, and a blocked library leaves a blank chart with nothing telling the bot.
 */
function scriptSourceError(html: string): string | null {
  for (const [, double, single, bare] of html.matchAll(SCRIPT_SRC)) {
    const src = (double ?? single ?? bare ?? "").trim()

    if (VIEW_LIBRARY_SCRIPTS.includes(src)) continue

    return `The script ${src} would be blocked: a view may load only ${VIEW_LIBRARY_SCRIPTS.join(" and ")}. Use one of those exact URLs, or inline the script.`
  }

  return null
}

/**
 * Stylesheets and style attributes (even inside scripts), comments skipped whole. Unclosed ones
 * run to the end, so the pattern stays linear.
 */
const CSS_SOURCE =
  /<!--[\s\S]*?(?:-->|$)|<style\b[^>]*(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))/gi

/** A viewport-height length (`100vh`, `.5svh`, `80dvh`), not one inside a base64 run. */
const VIEWPORT_HEIGHT = /(?<![\w.+/])(?:\d+(?:\.\d+)?|\.\d+)[sld]?vh(?![\w-])/i

/**
 * Why the view's CSS would make it grow without end, or null. The frame takes the view's height,
 * so a view sized by the viewport's height grows with every resize.
 */
function viewportHeightError(html: string): string | null {
  for (const [, sheet, double, single, bare] of html.matchAll(CSS_SOURCE)) {
    const found = VIEWPORT_HEIGHT.exec(sheet ?? double ?? single ?? bare ?? "")?.[0]

    if (found) {
      return `The view's CSS uses ${found}: the frame grows to fit the view, so a viewport height grows without end. Let content set the height, and give charts a fixed pixel height.`
    }
  }

  return null
}

/**
 * A `render_html` call's input → the view to show, or why it cannot be. The title is required and
 * cleaned; the HTML must be non-empty, at most `MAX_VIEW_BYTES` as UTF-8, its inline scripts
 * must parse, its script URLs must be the pinned libraries', and its CSS must not use
 * viewport-height units.
 */
export function prepareView(input: JsonValue): { view: HtmlView } | { error: string } {
  // A missing or non-string field reads as empty.
  const title = cleanTitle(isObject(input) && isString(input.title) ? input.title : "")

  if (!title) return { error: "Give the view a title." }

  const html = isObject(input) && isString(input.html) ? input.html : ""

  if (!html.trim()) return { error: "The view is empty: pass the whole HTML document in html." }

  const bytes = new TextEncoder().encode(html).byteLength

  if (bytes > MAX_VIEW_BYTES) {
    return {
      error: `The view is ${formatBytes(bytes)}; the limit is ${formatBytes(MAX_VIEW_BYTES)}. Load chart libraries from ${VIEW_LIBRARY_SCRIPTS.join(" or ")} instead of inlining them, and trim the data.`,
    }
  }

  const broken = scriptError(html)

  if (broken) return { error: broken }

  const blocked = scriptSourceError(html)

  if (blocked) return { error: blocked }

  const growing = viewportHeightError(html)

  if (growing) return { error: growing }

  return { view: { title, html } }
}

/**
 * What `html_preview` tells the bot about a checked view: each problem on its own line with what
 * to do, or that it is ready for `render_html`.
 */
export function previewReport(preview: ViewPreview): string {
  const sizes = preview.layouts.map(
    (layout) => `${layout.height} px tall at ${layout.width} px wide`,
  )
  const problems: string[] = []

  for (const layout of preview.layouts) {
    if (layout.height === 0) {
      problems.push(`At ${layout.width} px wide the view shows nothing: it has no height.`)
    }

    if (layout.overflows) {
      problems.push(
        `At ${layout.width} px wide the content is wider than the frame and scrolls sideways. Use fluid widths, wrap long rows, or let wide tables scroll inside their own box.`,
      )
    }

    if (layout.blankCanvases > 0) {
      problems.push(
        `At ${layout.width} px wide ${layout.blankCanvases} chart canvas(es) drew nothing. Check the chart's data and that its script ran.`,
      )
    }
  }

  const logged = preview.console.filter(
    (line) => line.level === "error" || line.level === "warning",
  )

  for (const line of logged) problems.push(`Console ${line.level}: ${line.text}`)

  const size = sizes.length > 0 ? `It is ${sizes.join(", ")}.` : ""

  if (problems.length === 0) {
    return [size, "No problems found. Show it with render_html, passing the same HTML."]
      .filter(Boolean)
      .join(" ")
  }

  return [
    size,
    `${problems.length} problem(s) to fix before you show it:`,
    ...problems.map((problem) => `- ${problem}`),
  ]
    .filter(Boolean)
    .join("\n")
}
