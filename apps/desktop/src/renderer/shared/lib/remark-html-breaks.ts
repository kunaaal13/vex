// Turns literal `<br>` tags in model output into line breaks, walking the mdast tree with the types
// in ./markdown-tree instead of @types/mdast.

import { flatMapChildren, type MdastNode, type MdastRoot } from "./markdown-tree"

const BREAK_TAG = /^<br\s*\/?>$/i
const BLOCK_CONTAINERS = new Set(["root", "blockquote", "listItem"])

function visit(node: MdastNode): void {
  if (!("children" in node)) return

  const inBlock = BLOCK_CONTAINERS.has(node.type)

  flatMapChildren<MdastNode>(node, (child) => {
    const isBreak = child.type === "html" && BREAK_TAG.test(child.value.trim())

    if (!isBreak) {
      visit(child)

      return [child]
    }

    // A `<br>` alone on its line is spacing between blocks; inline (often in a table cell) it
    // is a line break.
    return inBlock ? [] : [{ type: "break", position: child.position }]
  })
}

/** Remark plugin: models write `<br>`, and raw HTML is not rendered, so make it a line break. */
export function remarkHtmlBreaks() {
  return (tree: MdastRoot) => visit(tree)
}
