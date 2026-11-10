// Ported from synara apps/web/src/lib/remarkGithubAlerts.ts (without its find-offset
// bookkeeping, which Kriyabot does not use). Walks the mdast tree through shared guards
// so it needs no direct dependency on @types/mdast.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { hasKey, isArray, isObject, isString } from "@kriyabot/shared/guards"

/** The five GitHub alert kinds, as written in `> [!NOTE]`. */
export const GITHUB_ALERT_KINDS = ["note", "tip", "important", "warning", "caution"] as const

/** One GitHub alert kind. */
export type GithubAlertKind = (typeof GITHUB_ALERT_KINDS)[number]

// GitHub only recognises the marker alone on the first line of a blockquote.
const ALERT_MARKER_PATTERN = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i

function childrenOf(node: unknown): unknown[] {
  return hasKey(node, "children") && isArray(node.children) ? node.children : []
}

function typeOf(node: unknown): string {
  return hasKey(node, "type") && isString(node.type) ? node.type : ""
}

function toGithubAlert(node: Record<string, unknown>): void {
  const blockChildren = childrenOf(node)

  const paragraph = blockChildren[0]

  if (typeOf(paragraph) !== "paragraph") {
    return
  }

  const inline = childrenOf(paragraph)

  const text = inline[0]

  if (typeOf(text) !== "text" || !hasKey(text, "value") || !isString(text.value)) {
    return
  }

  const match = ALERT_MARKER_PATTERN.exec(text.value)

  const kind = match?.[1]

  if (!match || !kind) {
    return
  }

  // A marker followed by more inline content on the same line is not an alert.
  if (!match[0].endsWith("\n") && match[0].length === text.value.length && inline.length > 1) {
    if (typeOf(inline[1]) !== "break") {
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

  const data = isObject(node.data) ? node.data : {}

  const hProperties = isObject(data.hProperties) ? data.hProperties : {}

  node.data = {
    ...data,
    hProperties: { ...hProperties, "data-github-alert": kind.toLowerCase() },
  }
}

function visit(node: unknown): void {
  for (const child of childrenOf(node)) {
    if (isObject(child) && typeOf(child) === "blockquote") {
      toGithubAlert(child)
    }

    visit(child)
  }
}

/** Remark plugin: tags `> [!NOTE]` style blockquotes with `data-github-alert` and drops the marker. */
export function remarkGithubAlerts() {
  return (tree: unknown) => visit(tree)
}
