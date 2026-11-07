// Ported from synara apps/web/src/lib/remarkHtmlBreaks.ts, walking the mdast tree through
// shared guards instead of @types/mdast.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { hasKey, isArray, isObject, isString } from "@kriyabot/shared/guards"

const BREAK_TAG = /^<br\s*\/?>$/i

const BLOCK_CONTAINERS = new Set(["root", "blockquote", "listItem"])

function visit(node: Record<string, unknown>): void {
  if (!isArray(node.children)) return

  const inBlock = isString(node.type) && BLOCK_CONTAINERS.has(node.type)

  node.children = node.children.flatMap((child) => {
    if (!isObject(child)) return [child]

    const isBreak =
      child.type === "html" && isString(child.value) && BREAK_TAG.test(child.value.trim())

    if (!isBreak) {
      if (hasKey(child, "children")) visit(child)

      return [child]
    }

    // A `<br>` alone on its line is spacing between blocks; inline (often in a table cell) it
    // is a line break.
    return inBlock ? [] : [{ type: "break", position: child.position }]
  })
}

/** Remark plugin: models write `<br>`, and raw HTML is not rendered, so make it a line break. */
export function remarkHtmlBreaks() {
  return (tree: unknown) => {
    if (isObject(tree)) visit(tree)
  }
}
