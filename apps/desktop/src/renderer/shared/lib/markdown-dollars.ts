// Literal dollars versus inline math. Single-dollar math is on, so "$5 to $10" must stay text
// while "$x^2$" renders. Before parsing, every dollar that is not a math delimiter becomes a
// private-use placeholder; the rehype plugin and URL transform below turn the placeholders back
// into "$" after parsing.

import { defaultUrlTransform } from "react-markdown"

import type { HastNode, HastRoot } from "./markdown-tree"

const LITERAL_DOLLAR_PLACEHOLDER = ""

// `\$` is two source characters, so it gets a two-character placeholder: protecting stays
// length-preserving and source offsets keep matching the raw text.
const ESCAPED_DOLLAR_PLACEHOLDER = ""

/** Turns the placeholders back into `$`, including their URL-encoded forms in hrefs. */
export function restoreLiteralDollars(value: string): string {
  return value
    .replaceAll(ESCAPED_DOLLAR_PLACEHOLDER, "$")
    .replaceAll(LITERAL_DOLLAR_PLACEHOLDER, "$")
    .replaceAll(encodeURIComponent(ESCAPED_DOLLAR_PLACEHOLDER), "$")
    .replaceAll(encodeURIComponent(LITERAL_DOLLAR_PLACEHOLDER), "$")
}

/** react-markdown's `urlTransform`: restore dollars, then its default safe-URL filter. */
export const markdownUrlTransform = (href: string) =>
  defaultUrlTransform(restoreLiteralDollars(href))

function restoreInNode(node: HastNode): void {
  if (node.type === "text") {
    node.value = restoreLiteralDollars(node.value)
  }

  if ("children" in node) {
    for (const child of node.children) restoreInNode(child)
  }
}

/** Rehype plugin: restores literal dollars in rendered text. Runs after KaTeX. */
export function rehypeRestoreLiteralDollars() {
  return (tree: HastRoot) => restoreInNode(tree)
}

const INLINE_MATH_HINT_REGEX = /[\\^_=+\-*/<>()[\]{}]/
const ALL_CAPS_DOLLAR_IDENTIFIER_REGEX = /^[A-Z][A-Z0-9_]{1,31}$/

function isLineStart(value: string, index: number): boolean {
  return index === 0 || value[index - 1] === "\n"
}

function matchFenceDelimiter(
  value: string,
  index: number,
): { marker: "`" | "~"; length: number } | null {
  if (!isLineStart(value, index)) {
    return null
  }

  const marker = value[index]

  if (marker !== "`" && marker !== "~") {
    return null
  }

  let cursor = index

  while (value[cursor] === marker) {
    cursor += 1
  }

  return cursor - index >= 3 ? { marker, length: cursor - index } : null
}

function findFenceEndIndex(
  value: string,
  index: number,
  marker: "`" | "~",
  length: number,
): number {
  let cursor = value.indexOf("\n", index)

  if (cursor === -1) {
    return value.length
  }

  cursor += 1

  while (cursor < value.length) {
    if (isLineStart(value, cursor) && value[cursor] === marker) {
      let markerEnd = cursor

      while (value[markerEnd] === marker) {
        markerEnd += 1
      }

      if (markerEnd - cursor >= length) {
        const lineEnd = value.indexOf("\n", markerEnd)

        return lineEnd === -1 ? value.length : lineEnd + 1
      }
    }

    const nextLine = value.indexOf("\n", cursor)

    if (nextLine === -1) {
      return value.length
    }

    cursor = nextLine + 1
  }

  return value.length
}

function findInlineCodeEndIndex(value: string, index: number, length: number): number {
  let cursor = index + length

  while (cursor < value.length) {
    if (value[cursor] !== "`") {
      cursor += 1
      continue
    }

    let markerEnd = cursor

    while (value[markerEnd] === "`") {
      markerEnd += 1
    }

    if (markerEnd - cursor === length) {
      return markerEnd
    }

    cursor = markerEnd
  }

  return value.length
}

function looksLikeInlineMath(content: string): boolean {
  const trimmed = content.trim()

  if (trimmed.length === 0) {
    return false
  }

  if (ALL_CAPS_DOLLAR_IDENTIFIER_REGEX.test(trimmed)) {
    return false
  }

  if (INLINE_MATH_HINT_REGEX.test(trimmed)) {
    return true
  }

  return /^(?:\d+(?:\.\d+)?)?[A-Za-z][A-Za-z0-9]{0,15}$/.test(trimmed)
}

// Reject obvious literal/currency dollars before searching for a closing math delimiter.
function canOpenInlineMath(value: string, index: number): boolean {
  const next = value[index + 1]

  if (!next || /\s/.test(next)) {
    return false
  }

  if (/\d/.test(next)) {
    const closingIndex = findInlineMathClosingDollar(value, index + 1)

    if (closingIndex === -1 || /\d/.test(value[closingIndex + 1] ?? "")) {
      return false
    }

    // A numeric prefix can be a coefficient. Require a complete expression
    // on this line; do not pair prices across lines or consume `$5-$10`.
    const content = value.slice(index + 1, closingIndex)

    return !/[\r\n]/.test(content) && looksLikeInlineMath(content)
  }

  return true
}

// Markdown math delimiters should hug content; loose "$ " endings are treated as prose.
function canCloseInlineMath(value: string, index: number): boolean {
  const previous = value[index - 1]

  if (!previous || /\s/.test(previous)) {
    return false
  }

  return true
}

function findInlineMathClosingDollar(value: string, index: number): number {
  let cursor = index

  while (cursor < value.length) {
    if (value[cursor] === "\\") {
      cursor += 2
      continue
    }

    const linkEnd = findInlineMarkdownLinkEnd(value, cursor)

    if (linkEnd !== -1) {
      // Dollars in Markdown links/images cannot close preceding literal text.
      // Dollar-free [f](x) remains valid inside a TeX expression.
      if (value.slice(cursor, linkEnd).includes("$")) {
        return -1
      }

      cursor = linkEnd
      continue
    }

    if (value[cursor] === "$") {
      return canCloseInlineMath(value, cursor) ? cursor : -1
    }

    cursor += 1
  }

  return -1
}

function protectLiteralDollarsInMarkdownLinks(value: string): string {
  let result = ""
  let cursor = 0
  let copied = 0

  const replace = (end: number, text: string) => {
    result += value.slice(copied, cursor) + text
    cursor = end
    copied = end
  }

  while (cursor < value.length) {
    if (value[cursor] === "\\" && value[cursor + 1] === "$") {
      replace(cursor + 2, ESCAPED_DOLLAR_PLACEHOLDER)
      continue
    }

    // Scan links and math together: splitting at every `[` breaks TeX such as
    // \left[...\right] before its closing dollars can be found. A math span is
    // consumed whole below, so brackets inside it never enter link detection.
    const linkEnd = findInlineMarkdownLinkEnd(value, cursor)

    if (linkEnd !== -1) {
      const link = value.slice(cursor, linkEnd)

      if (link.includes("$")) replace(linkEnd, link.replaceAll("$", LITERAL_DOLLAR_PLACEHOLDER))
      else cursor = linkEnd

      continue
    }

    if (value.startsWith("$$", cursor)) {
      const closingIndex = value.indexOf("$$", cursor + 2)

      if (closingIndex === -1) {
        replace(cursor + 2, `${LITERAL_DOLLAR_PLACEHOLDER}${LITERAL_DOLLAR_PLACEHOLDER}`)
        continue
      }

      cursor = closingIndex + 2
      continue
    }

    if (value[cursor] === "$") {
      if (!canOpenInlineMath(value, cursor)) {
        replace(cursor + 1, LITERAL_DOLLAR_PLACEHOLDER)
        continue
      }

      const closingIndex = findInlineMathClosingDollar(value, cursor + 1)

      if (closingIndex === -1) {
        replace(cursor + 1, LITERAL_DOLLAR_PLACEHOLDER)
        continue
      }

      const content = value.slice(cursor + 1, closingIndex)

      if (looksLikeInlineMath(content)) cursor = closingIndex + 1
      else
        replace(
          closingIndex + 1,
          `${LITERAL_DOLLAR_PLACEHOLDER}${content}${LITERAL_DOLLAR_PLACEHOLDER}`,
        )

      continue
    }

    cursor += 1
  }

  return result + value.slice(copied)
}

function findMarkdownBracketEnd(value: string, startIndex: number): number {
  let depth = 0
  let cursor = startIndex

  while (cursor < value.length) {
    if (value[cursor] === "\\") {
      cursor += 2
      continue
    }

    if (value[cursor] === "[") {
      depth += 1
    } else if (value[cursor] === "]") {
      depth -= 1

      if (depth === 0) {
        return cursor
      }
    }

    cursor += 1
  }

  return -1
}

function findMarkdownParenEnd(value: string, startIndex: number): number {
  let depth = 0
  let cursor = startIndex

  while (cursor < value.length) {
    if (value[cursor] === "\\") {
      cursor += 2
      continue
    }

    if (value[cursor] === "(") {
      depth += 1
    } else if (value[cursor] === ")") {
      depth -= 1

      if (depth === 0) {
        return cursor
      }
    }

    cursor += 1
  }

  return -1
}

function findInlineMarkdownLinkEnd(value: string, index: number): number {
  const bracketStart = value[index] === "!" && value[index + 1] === "[" ? index + 1 : index

  if (value[bracketStart] !== "[") {
    return -1
  }

  const bracketEnd = findMarkdownBracketEnd(value, bracketStart)

  if (bracketEnd === -1 || value[bracketEnd + 1] !== "(") {
    return -1
  }

  const parenEnd = findMarkdownParenEnd(value, bracketEnd + 1)

  return parenEnd === -1 ? -1 : parenEnd + 1
}

/** Marks every dollar that is not a math delimiter, leaving code spans and fences alone. */
export function protectLiteralMarkdownDollars(value: string): string {
  if (!value.includes("$")) return value

  let result = ""
  let cursor = 0

  while (cursor < value.length) {
    const fenceDelimiter = matchFenceDelimiter(value, cursor)

    if (fenceDelimiter) {
      const fenceEndIndex = findFenceEndIndex(
        value,
        cursor,
        fenceDelimiter.marker,
        fenceDelimiter.length,
      )

      result += value.slice(cursor, fenceEndIndex)
      cursor = fenceEndIndex
      continue
    }

    if (value[cursor] === "`") {
      let markerEnd = cursor

      while (value[markerEnd] === "`") {
        markerEnd += 1
      }

      const inlineCodeEndIndex = findInlineCodeEndIndex(value, cursor, markerEnd - cursor)

      result += value.slice(cursor, inlineCodeEndIndex)
      cursor = inlineCodeEndIndex
      continue
    }

    let nextCodeIndex = cursor

    while (nextCodeIndex < value.length) {
      if (value[nextCodeIndex] === "`" || matchFenceDelimiter(value, nextCodeIndex)) {
        break
      }

      nextCodeIndex += 1
    }

    result += protectLiteralDollarsInMarkdownLinks(value.slice(cursor, nextCodeIndex))
    cursor = nextCodeIndex
  }

  return result
}
