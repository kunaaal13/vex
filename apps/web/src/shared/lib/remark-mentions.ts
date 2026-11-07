import { isArray, isObject, isString } from "@kriyabot/shared/guards"

/** `@Name` where the name is letters, digits, `_` or `-`, not glued to a word before it. */
const MENTION = /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_-]+)/gu

/** Inside these the text stays literal: code, and links that already carry their own label. */
const LITERAL = new Set(["code", "inlineCode", "link", "linkReference", "math", "inlineMath"])

/** A text node's value split into plain text and `@Name` mention spans. */
function splitText(value: string, position: unknown): unknown[] {
  const parts: unknown[] = []
  let last = 0

  for (const match of value.matchAll(MENTION)) {
    const lead = match[1] ?? ""
    const name = match[2] ?? ""
    const start = match.index + lead.length

    if (start > last) parts.push({ type: "text", value: value.slice(last, start) })

    parts.push({
      type: "mention",
      data: { hName: "span", hProperties: { dataMention: name } },
      children: [{ type: "text", value: `@${name}` }],
      position,
    })
    last = start + name.length + 1
  }

  if (parts.length === 0) return [{ type: "text", value, position }]

  if (last < value.length) parts.push({ type: "text", value: value.slice(last) })

  return parts
}

function visit(node: Record<string, unknown>): void {
  if (!isArray(node.children)) return

  node.children = node.children.flatMap((child) => {
    if (!isObject(child) || (isString(child.type) && LITERAL.has(child.type))) return [child]

    if (child.type === "text" && isString(child.value))
      return splitText(child.value, child.position)

    visit(child)

    return [child]
  })
}

/**
 * Remark plugin: every `@Name` becomes `<span data-mention="Name">`. Which names are real bots is
 * decided when rendering, so the parsed tree does not depend on who is in the room.
 */
export function remarkMentions() {
  return (tree: unknown) => {
    if (isObject(tree)) visit(tree)
  }
}
