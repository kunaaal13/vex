import { flatMapChildren, type MdastNode, type MdastRoot } from "./markdown-tree"

/**
 * A tag token: `@Name` (bot), `/name` (skill) or `#name` (MCP server), not glued to a word, path
 * or URL before it, and not running on into one after it.
 */
const TAG = /(?<![\p{L}\p{N}_@/#.:-])([@/#])([\p{L}\p{N}][\p{L}\p{N}_.-]*?)(?=$|[^\p{L}\p{N}_/-])/gu

/** Inside these the text stays literal: code, and links that already carry their own label. */
const LITERAL = new Set(["code", "inlineCode", "link", "linkReference", "math", "inlineMath"])

type Text = Extract<MdastNode, { type: "text" }>

/**
 * A text node's value split into plain text and tag spans. A tag is a text node carrying
 * `hName`, which remark-rehype turns into a `<span>` around its text.
 */
function splitText(value: string, position: Text["position"]): Text[] {
  const parts: Text[] = []
  let last = 0

  for (const match of value.matchAll(TAG)) {
    const token = match[0]

    if (match.index > last) parts.push({ type: "text", value: value.slice(last, match.index) })

    parts.push({
      type: "text",
      value: token,
      data: { hName: "span", hProperties: { dataTag: token } },
      position,
    })
    last = match.index + token.length
  }

  if (parts.length === 0) return [{ type: "text", value, position }]

  if (last < value.length) parts.push({ type: "text", value: value.slice(last) })

  return parts
}

function visit(node: MdastNode): void {
  if (!("children" in node)) return

  flatMapChildren<MdastNode>(node, (child) => {
    if (LITERAL.has(child.type)) return [child]

    if (child.type === "text") return splitText(child.value, child.position)

    visit(child)

    return [child]
  })
}

/**
 * Remark plugin: every `@Name`, `/name` and `#name` becomes `<span data-tag="…">`. Which ones are
 * real bots, skills or servers is decided when rendering, so the parse does not depend on them.
 */
export function remarkTags() {
  return (tree: MdastRoot) => visit(tree)
}
