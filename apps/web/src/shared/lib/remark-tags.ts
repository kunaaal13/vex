import { isArray, isObject, isString } from "@kriyabot/shared/guards"

/**
 * A tag token: `@Name` (bot), `/name` (skill) or `#name` (MCP server), not glued to a word, path
 * or URL before it, and not running on into one after it.
 */
const TAG = /(?<![\p{L}\p{N}_@/#.:-])([@/#])([\p{L}\p{N}][\p{L}\p{N}_.-]*?)(?=$|[^\p{L}\p{N}_/-])/gu

/** Inside these the text stays literal: code, and links that already carry their own label. */
const LITERAL = new Set(["code", "inlineCode", "link", "linkReference", "math", "inlineMath"])

/** A text node's value split into plain text and tag spans. */
function splitText(value: string, position: unknown): unknown[] {
  const parts: unknown[] = []

  let last = 0

  for (const match of value.matchAll(TAG)) {
    const token = match[0]

    if (match.index > last) parts.push({ type: "text", value: value.slice(last, match.index) })

    parts.push({
      type: "tag",
      data: { hName: "span", hProperties: { dataTag: token } },
      children: [{ type: "text", value: token }],
      position,
    })
    last = match.index + token.length
  }

  if (parts.length === 0) return [{ type: "text", value, position }]

  if (last < value.length) parts.push({ type: "text", value: value.slice(last) })

  return parts
}

function visit(node: Record<string, unknown>): void {
  if (!isArray(node.children)) return

  node.children = node.children.flatMap((child) => {
    if (!isObject(child) || (isString(child.type) && LITERAL.has(child.type))) return [child]

    if (child.type === "text" && isString(child.value)) {
      return splitText(child.value, child.position)
    }

    visit(child)

    return [child]
  })
}

/**
 * Remark plugin: every `@Name`, `/name` and `#name` becomes `<span data-tag="…">`. Which ones are
 * real bots, skills or servers is decided when rendering, so the parse does not depend on them.
 */
export function remarkTags() {
  return (tree: unknown) => {
    if (isObject(tree)) visit(tree)
  }
}
