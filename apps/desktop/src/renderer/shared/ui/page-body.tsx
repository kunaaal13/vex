// The one page column (docs/interface.md, "One page column"). List and settings pages share 48rem,
// form pages narrow to 36rem, and every page keeps the same side gutters and top inset, so the
// column never moves when navigation changes screens. A page never picks its own width.

import { cn } from "cn"
import type * as React from "react"

/** `list` for list and settings pages (48rem); `form` for single-form pages (36rem). */
type PageBodyWidth = "list" | "form"

/**
 * `page`: the shared top inset under the app bar. `hero`: Home's exception, vertical only: its
 * hero centres in the window, so the column fills the height and spends a lifted bottom inset.
 */
type PageBodyInset = "page" | "hero"

const WIDTH = { list: "max-w-3xl", form: "max-w-xl" } satisfies Record<PageBodyWidth, string>

const INSET = {
  page: "pt-12 pb-16 sm:pt-16",
  hero: "grid min-h-full content-center pt-12 pb-[max(3rem,10vh)]",
} satisfies Record<PageBodyInset, string>

/** Props for `PageBody`; `className` is for the column's inner layout (`grid gap-6`), not width. */
type PageBodyProps = React.ComponentProps<"div"> & {
  width?: PageBodyWidth
  inset?: PageBodyInset
}

/** The centred page column with the shared width, gutters and insets. Put it inside the page's `<main>`. */
function PageBody({ width = "list", inset = "page", className, ...props }: PageBodyProps) {
  return (
    <div
      data-slot="page-body"
      data-width={width}
      className={cn("mx-auto w-full px-4 sm:px-6", WIDTH[width], INSET[inset], className)}
      {...props}
    />
  )
}

export { PageBody, type PageBodyInset, type PageBodyProps, type PageBodyWidth }
