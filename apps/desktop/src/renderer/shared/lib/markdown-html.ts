// HTML rewrites for chat markdown. Words hands each element it generates to a hook as an HTML
// string; these rewrites give the output Vex's look. React parts (tag pills, link icons, images,
// diagrams) go in as island hosts, which Words' React renderer mounts as portals. Pure: no DOM and
// no React, so every rewrite is a string in, string out.

import { isNull, isUndefined } from "@vex/core/utils/guards"

import { describeLink, isBareLink, isExternalHttp } from "./link-chips"

/** Escapes text for HTML content and double-quoted attribute values. */
export const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } satisfies Record<
  string,
  string
>

const ENTITY = /&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi

const isNamedEntity = (name: string): name is keyof typeof NAMED_ENTITIES =>
  Object.hasOwn(NAMED_ENTITIES, name)

/** Decodes the entities Words writes: the five named ones and numeric references. */
export function decodeHtml(value: string): string {
  return value.replaceAll(ENTITY, (whole, decimal: string, hex: string, named: string) => {
    if (decimal) return String.fromCodePoint(Number.parseInt(decimal, 10))

    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16))

    const name = named.toLowerCase()

    return isNamedEntity(name) ? NAMED_ENTITIES[name] : whole
  })
}

/** The plain text of an HTML fragment: tags dropped, entities decoded. */
export const htmlText = (html: string) => decodeHtml(html.replaceAll(/<[^>]*>/g, ""))

/** Display equations keep their full size in a keyboard-scrollable region. */
export function displayMathHtml(html: string): string {
  if (!html.includes(' data-markdown="math-display"')) return html

  return `<span class="math-scroll focus-visible:focus-ring-inset" role="group" aria-label="Equation" tabindex="0">${html}</span>`
}

/** What an island carries to its React component. Words requires a non-empty `id`. */
export type IslandFields = Readonly<{ id: string } & Record<string, string>>

/**
 * The host Words mounts an island into: a content slot for the React portal and a fallback shown
 * until it mounts. The key is a JSON array, so Words numbers repeats of one id instead of
 * dropping them.
 */
export function islandHost(
  tag: "span" | "div",
  name: string,
  fields: IslandFields,
  fallbackHtml: string,
): string {
  const key = escapeHtml(JSON.stringify([name, fields.id]))
  const data = escapeHtml(JSON.stringify(fields))

  return (
    `<${tag} data-words-island="${escapeHtml(name)}" data-words-island-id="${key}" ` +
    `data-words-island-data="${data}"><${tag} data-words-island-content></${tag}>` +
    `<${tag} data-words-island-fallback>${fallbackHtml}</${tag}></${tag}>`
  )
}

/** The value of `name` in an opening tag's attribute text, still HTML-escaped. */
function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(attributes)

  return match?.[1]
}

const ANCHOR = /^<a\b([^>]*)>([\s\S]*)<\/a>$/

const NEW_TAB = ' target="_blank" rel="noopener noreferrer"'

/**
 * A link opens in a new tab. An external one leads with its site's icon; a bare URL (pasted or
 * autolinked) becomes a chip with a short label such as `owner/repo#12`.
 */
export function linkHtml(html: string): string {
  const match = ANCHOR.exec(html)

  if (isNull(match)) return html

  const [, attributes = "", inner = ""] = match
  const href = attribute(attributes, "href")

  if (isUndefined(href)) return html

  const url = decodeHtml(href)

  if (!isExternalHttp(url)) return `<a${attributes}${NEW_TAB}>${inner}</a>`

  const icon = islandHost("span", "link-icon", { id: url, url }, "")

  if (!isBareLink(htmlText(inner), url)) {
    return `<a${attributes}${NEW_TAB} data-link="external">${icon}${inner}</a>`
  }

  const label = escapeHtml(describeLink(url).label)

  return `<a${attributes}${NEW_TAB} data-link="chip" title="${escapeHtml(url)}">${icon}${label}</a>`
}

/**
 * An image becomes an island that shows it (or, from another site, a placeholder until the reader
 * asks). Until the island mounts its alt text stands in: never the `<img>` itself, which would
 * fetch a model-authored URL before anyone chose to.
 */
export function imageHtml(html: string): string {
  const src = attribute(html, "src")

  if (isUndefined(src)) return html

  const alt = attribute(html, "alt") ?? ""
  const url = decodeHtml(src)

  return islandHost("span", "image", { id: url, src: url, alt: decodeHtml(alt) }, alt)
}

/** The five GitHub alert kinds, as written in `> [!NOTE]`. */
export const GITHUB_ALERT_KINDS = ["note", "tip", "important", "warning", "caution"] as const

/** One GitHub alert kind. */
export type GithubAlertKind = (typeof GITHUB_ALERT_KINDS)[number]

const isAlertKind = (value: string): value is GithubAlertKind =>
  GITHUB_ALERT_KINDS.some((kind) => kind === value)

// GitHub only takes the marker alone on the first line of a blockquote: after it comes a line
// break (soft or hard) or the end of the paragraph.
const ALERT_MARKER =
  /^(<blockquote\b[^>]*)>(\s*)<p([^>]*)>\[!(note|tip|important|warning|caution)\][ \t]*(\n|<br\b[^>]*>\n?|<\/p>\n?)/i

/**
 * A blockquote that opens with `[!NOTE]` and friends becomes a GitHub alert: the marker gives way
 * to a title row (`titleHtml` for its kind) and the blockquote carries `data-github-alert`.
 */
export function githubAlertHtml(
  html: string,
  titleHtml: (kind: GithubAlertKind) => string,
): string {
  const match = ALERT_MARKER.exec(html)

  if (isNull(match)) return html

  const [whole, open = "", space = "", paragraph = "", marker = "", after = ""] = match
  const kind = marker.toLowerCase()

  if (!isAlertKind(kind)) return html

  const rest = html.slice(whole.length)
  const title = `${open} data-github-alert="${kind}">${space}${titleHtml(kind)}`

  // A marker alone in its paragraph leaves nothing of that paragraph behind.
  if (after.startsWith("</p>")) return title + rest

  return `${title}<p${paragraph}>${rest}`
}

const CODE_HEADER = /^<div data-markdown="code-header"><span>([^<]*)<\/span><span><\/span><\/div>$/

/** A code block's header with `actionsHtml(language)` in its (empty) button slot. */
export function codeHeaderHtml(html: string, actionsHtml: (language: string) => string): string {
  const match = CODE_HEADER.exec(html)

  if (isNull(match)) return html

  const [, language = ""] = match

  return (
    `<div data-markdown="code-header"><span>${language}</span>` +
    `<span data-code-actions>${actionsHtml(decodeHtml(language))}</span></div>`
  )
}

/**
 * A tag token: `@Name` (bot), `/name` (skill) or `#name` (MCP server), not glued to a word, path
 * or URL before it, and not running on into one after it.
 */
const TAG = /(?<![\p{L}\p{N}_@/#.:-])([@/#])([\p{L}\p{N}][\p{L}\p{N}_.-]*?)(?=$|[^\p{L}\p{N}_/-])/gu

/** Inside these the text stays literal: code, links, drawn math and islands. */
const LITERAL_ELEMENTS = new Set(["a", "code", "pre", "svg", "math", "kbd", "samp"])

const VOID_ELEMENTS = new Set([
  "area",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "source",
  "track",
  "wbr",
])

const ELEMENT_TAG = /<(\/?)([a-zA-Z][\w-]*)[^>]*>/g

/** One open element while walking HTML: its name, and whether its text stays literal. */
interface OpenElement {
  name: string
  literal: boolean
}

/** Replaces each tag token in `text` that `isKnown` accepts with a `tag` island. */
function replaceTags(text: string, isKnown: (token: string) => boolean): string {
  return text.replaceAll(TAG, (token) => {
    if (!isKnown(token)) return token

    return islandHost("span", "tag", { id: token.toLowerCase(), token }, token)
  })
}

/**
 * Every `@Name`, `/name` and `#name` in an element's text that `isKnown` accepts becomes a `tag`
 * island, leaving code, links, math and existing islands alone. Running it again on its own output
 * changes nothing, so nested elements can each pass through it.
 */
export function tagPillsHtml(html: string, isKnown: (token: string) => boolean): string {
  const open: OpenElement[] = []
  let literalDepth = 0
  let result = ""
  let last = 0

  for (const match of html.matchAll(ELEMENT_TAG)) {
    const text = html.slice(last, match.index)

    result += literalDepth > 0 ? text : replaceTags(text, isKnown)
    result += match[0]
    last = match.index + match[0].length

    const closing = match[1] === "/"
    const name = match[2]?.toLowerCase() ?? ""

    if (closing) {
      const at = open.findLastIndex((element) => element.name === name)

      for (const element of open.splice(Math.max(at, 0))) {
        if (element.literal) literalDepth -= 1
      }

      continue
    }

    if (VOID_ELEMENTS.has(name) || match[0].endsWith("/>")) continue

    const literal = LITERAL_ELEMENTS.has(name) || match[0].includes(" data-words-island=")

    open.push({ name, literal })

    if (literal) literalDepth += 1
  }

  const tail = html.slice(last)

  return result + (literalDepth > 0 ? tail : replaceTags(tail, isKnown))
}

/** Fences open and close on these, so text inside them is never rewritten. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/**
 * What a person typed, with each single newline made a hard break (two trailing spaces), as
 * people mean it in chat. Fenced code keeps its lines as they are.
 */
export function hardLineBreaks(text: string): string {
  const lines = text.split("\n")
  let fence: string | null = null

  return lines
    .map((line, index) => {
      const marker = FENCE.exec(line)?.[1]

      if (!isUndefined(marker)) {
        if (fence === null) fence = marker
        else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null

        return line
      }

      const next = lines[index + 1]

      if (fence !== null || isUndefined(next) || line.trim() === "" || next.trim() === "") {
        return line
      }

      return `${line}  `
    })
    .join("\n")
}
