/** Plain-text helpers for showing Markdown where it is not rendered (notifications, previews). Pure. */

/** Markdown rewrites, applied in order; each keeps the words and drops the syntax. */
const MARKDOWN_RULES: readonly (readonly [RegExp, string])[] = [
  // Fence lines go; the code inside stays.
  [/^[ \t]*(```|~~~).*$/gm, ""],
  [/!\[([^\]]*)\]\([^)]*\)/g, "$1"],
  [/\[([^\]]+)\]\([^)]*\)/g, "$1"],
  [/\[([^\]]+)\]\[[^\]]*\]/g, "$1"],
  [/^ {0,3}\[[^\]]+\]:[ \t]+\S+.*$/gm, ""],
  [/<(https?:\/\/[^>\s]+)>/g, "$1"],
  [/<\/?[a-z][^>]*>/gi, ""],
  [/^ {0,3}#{1,6}[ \t]+/gm, ""],
  [/^ {0,3}>[ \t]?/gm, ""],
  [/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, ""],
  // Table separator rows, then the pipes around cells, then the ones between them.
  [/^[ \t]*\|?(?:[ \t]*:?-{2,}:?[ \t]*\|)+[ \t]*(?::?-+:?)?[ \t]*$\n?/gm, ""],
  [/^[ \t]*\|[ \t]*|[ \t]*\|[ \t]*$/gm, ""],
  [/[ \t]*\|[ \t]*/g, " · "],
  [/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, ""],
  [/`([^`]*)`/g, "$1"],
  [/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2"],
  [/(^|[^\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?!\w)/g, "$1$2"],
  [/(^|[^\w])_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g, "$1$2"],
  [/~~(?=\S)(.+?)(?<=\S)~~/g, "$1"],
  [/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1"],
]

/**
 * The words of a Markdown text without its syntax: links keep their text, emphasis, headings,
 * quotes, list markers, fences and table pipes go. Paragraphs stay on their own lines.
 */
export function plainText(markdown: string): string {
  const stripped = MARKDOWN_RULES.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    markdown,
  )

  return stripped
    .split("\n")
    .map((line) => line.replaceAll(/[ \t]+/g, " ").trim())
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()
}

/** All whitespace, line breaks included, as single spaces. */
export function oneLine(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim()
}

/** At most `max` characters, cut with an ellipsis when longer. */
export function clip(text: string, max: number): string {
  const trimmed = text.trim()

  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed
}
