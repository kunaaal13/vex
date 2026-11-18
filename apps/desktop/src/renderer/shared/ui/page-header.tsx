// The title block every page opens with: a 28px display title over one muted line. Form pages
// centre it over their column; list and settings pages align it to the start, with an optional
// action on the right.

import { cn } from "cn"
import type { ReactNode } from "react"

/** The gap the header puts under itself, before the first block of the page. */
const SPACE_AFTER = { page: "mb-8", grid: "mb-2", none: "mb-0" } as const

/** A page's title, its one-line description and an optional action beside them. */
export function PageHeader({
  title,
  description,
  action,
  align = "start",
  spaceAfter = "page",
  className,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  /** `center` for form pages (one centred column), `start` for list and settings pages. */
  align?: "start" | "center"
  /**
   * `page`: 32px, for a page whose own container has no gap. `grid`: 8px, for a page whose body
   * sits in a `gap-6` grid, which reaches the same 32px in total. `none`: the page spaces it.
   */
  spaceAfter?: keyof typeof SPACE_AFTER
  className?: string
}) {
  const centered = align === "center"

  return (
    <header
      className={cn(
        "flex flex-col gap-4",
        SPACE_AFTER[spaceAfter],
        centered ? "items-center text-center" : "sm:flex-row sm:items-start sm:justify-between",
        className,
      )}
    >
      <div className={cn("grid min-w-0 flex-1 gap-1.5", centered ? "justify-items-center" : null)}>
        <h1 className="font-display text-[28px] leading-tight font-medium tracking-[-0.02em] text-balance text-foreground">
          {title}
        </h1>
        {description ? (
          <p className="max-w-[60ch] text-md text-pretty text-muted-foreground empty:hidden">
            {description}
          </p>
        ) : null}
      </div>
      {action ? (
        <div className="flex max-w-full min-w-0 items-center gap-2 overflow-x-auto">{action}</div>
      ) : null}
    </header>
  )
}

/** Class for a quiet inline link in a muted sentence ("Or start from a template."). */
export const QUIET_LINK =
  "text-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:decoration-foreground"
