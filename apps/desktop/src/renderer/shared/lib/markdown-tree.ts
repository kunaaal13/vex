// mdast and hast node types, read off the markdown libraries' own signatures so the app needs no
// direct dependency on @types/mdast or @types/hast.

import type { ExtraProps } from "react-markdown"
import type rehypeKatex from "rehype-katex"
import type remarkBreaks from "remark-breaks"

/** The mdast tree a remark plugin receives. */
export type MdastRoot = Parameters<ReturnType<typeof remarkBreaks>>[0]

/** Any mdast node: the root or anything inside it. */
export type MdastNode = MdastRoot | MdastRoot["children"][number]

/** The hast tree a rehype plugin receives. */
export type HastRoot = Parameters<ReturnType<typeof rehypeKatex>>[0]

/** Any hast node: the root or anything inside it. */
export type HastNode = HastRoot | HastRoot["children"][number]

/** A hast element, as react-markdown hands it to a component. */
export type HastElement = NonNullable<ExtraProps["node"]>

/** Anything inside a hast element: an element, text or a comment. */
export type HastContent = HastElement["children"][number]

/** Replaces each of a parent's children with the nodes `replace` returns for it, in order. */
export function flatMapChildren<Child>(
  parent: { children: Child[] },
  replace: (child: Child) => Child[],
): void {
  parent.children = parent.children.flatMap(replace)
}
