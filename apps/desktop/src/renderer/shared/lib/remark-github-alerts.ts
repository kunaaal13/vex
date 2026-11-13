// GitHub alerts (`> [!NOTE]` and friends) as styled callouts. Walks the mdast tree with the types
// in ./markdown-tree, so it needs no direct dependency on @types/mdast.

import type { MdastNode, MdastRoot } from "./markdown-tree"

type Blockquote = Extract<MdastNode, { type: "blockquote" }>

/** The five GitHub alert kinds, as written in `> [!NOTE]`. */
export const GITHUB_ALERT_KINDS = ["note", "tip", "important", "warning", "caution"] as const

/** One GitHub alert kind. */
export type GithubAlertKind = (typeof GITHUB_ALERT_KINDS)[number]

// GitHub only recognises the marker alone on the first line of a blockquote.
const ALERT_MARKER_PATTERN = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i

/** Tags a blockquote that opens with `[!NOTE]` and friends, and drops the marker. */
function toGithubAlert(node: Blockquote): void {
  const blockChildren = node.children
  const paragraph = blockChildren[0]

  if (paragraph?.type !== "paragraph") {
    return
  }

  const inline = paragraph.children
  const text = inline[0]

  if (text?.type !== "text") {
    return
  }

  const match = ALERT_MARKER_PATTERN.exec(text.value)
  const kind = match?.[1]

  if (!match || !kind) {
    return
  }

  // A marker followed by more inline content on the same line is not an alert.
  if (!match[0].endsWith("\n") && match[0].length === text.value.length && inline.length > 1) {
    if (inline[1]?.type !== "break") {
      return
    }

    inline.splice(1, 1)
  }

  text.value = text.value.slice(match[0].length)

  if (text.value === "") {
    inline.shift()
  }

  if (inline.length === 0) {
    blockChildren.shift()
  }

  node.data = {
    ...node.data,
    hProperties: { ...node.data?.hProperties, "data-github-alert": kind.toLowerCase() },
  }
}

function visit(node: MdastNode): void {
  if (!("children" in node)) return

  for (const child of node.children) {
    if (child.type === "blockquote") {
      toGithubAlert(child)
    }

    visit(child)
  }
}

/** Remark plugin: tags `> [!NOTE]` style blockquotes with `data-github-alert` and drops the marker. */
export function remarkGithubAlerts() {
  return (tree: MdastRoot) => visit(tree)
}
