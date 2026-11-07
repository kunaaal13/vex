import { MAX_PAGE_BYTES, MAX_PAGE_TITLE } from "@kriyabot/protocol/pages"
import { hasKey, isObject, isString } from "@kriyabot/shared/guards"

import { formatBytes } from "./kinds"

/** Pages bots publish with `page_publish`: checking them and how they are served. Pure. */

/** The one outside host a page may load scripts, styles and fonts from (chart libraries). */
export const PAGE_CDN = "https://cdn.jsdelivr.net"

/**
 * The policy every page is served with. `sandbox allow-scripts` without `allow-same-origin` gives
 * the page an opaque origin, so its script never sees the app's cookies, storage or DOM, even when
 * the page is opened on its own. It may run its own inline script and style and load from
 * `PAGE_CDN`; it may not fetch, submit forms, open popups or load outside images (no beacons).
 * There is no `frame-ancestors`: browsers disagree on whether `'self'` still matches once the
 * sandbox makes the origin opaque, and another site's frame gets no session cookie (Lax) anyway.
 */
export const PAGE_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  `script-src 'unsafe-inline' ${PAGE_CDN}`,
  `style-src 'unsafe-inline' ${PAGE_CDN}`,
  `font-src data: ${PAGE_CDN}`,
  "img-src data: blob:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ")

/** A page a bot made, checked and ready to store. */
export interface BotPage {
  title: string
  bytes: ArrayBuffer
}

const field = (input: unknown, key: string): string =>
  isObject(input) && hasKey(input, key) && isString(input[key]) ? input[key] : ""

/** A C0 control character or DEL, which a title shown in the chat must not carry. */
const isControl = (char: string): boolean => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127

/** Control characters out, whitespace runs folded, at most `MAX_PAGE_TITLE` characters. */
function cleanTitle(value: string): string {
  return Array.from(value, (char) => (isControl(char) ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PAGE_TITLE)
}

/**
 * A `page_publish` call's input → the page to store, or why it cannot be. The title is required
 * and cleaned; the HTML must be non-empty and at most `MAX_PAGE_BYTES` as UTF-8.
 */
export function preparePage(input: unknown): { page: BotPage } | { error: string } {
  const title = cleanTitle(field(input, "title"))

  if (!title) return { error: "Give the page a title." }

  const html = field(input, "html")

  if (!html.trim()) return { error: "The page is empty: pass the whole HTML document in html." }

  const bytes = new TextEncoder().encode(html)

  if (bytes.byteLength > MAX_PAGE_BYTES) {
    return {
      error: `The page is ${formatBytes(bytes.byteLength)}; the limit is ${formatBytes(MAX_PAGE_BYTES)}. Load chart libraries from ${PAGE_CDN} instead of inlining them, and trim the data.`,
    }
  }

  return { page: { title, bytes: bytes.slice().buffer } }
}
