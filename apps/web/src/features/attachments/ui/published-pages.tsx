import type { PageRef } from "@kriyabot/protocol/pages"
import { cn } from "cn"
import { ExternalLink, PanelsTopLeft } from "lucide-react"

import { Button } from "@/shared/ui/button"

import { pageUrl } from "../model/page-url"

/**
 * One published page: its title, a button that opens it full size in a new tab, and the page in
 * a fixed-height frame. `sandbox="allow-scripts"` without `allow-same-origin` keeps its script in
 * an opaque origin, away from the app's cookies and DOM; the server's `PAGE_CSP` says the same,
 * so the page is sandboxed even when opened on its own.
 */
function PublishedPage({ page }: { page: PageRef }) {
  const url = pageUrl(page.id)

  return (
    <figure className="flex flex-col overflow-hidden rounded-xl border border-border bg-background">
      <figcaption className="flex min-w-0 items-center gap-2 border-b border-border py-1.5 pr-1.5 pl-3">
        <PanelsTopLeft aria-hidden="true" className="size-4 shrink-0 text-text-secondary" />
        <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={page.title}>
          {page.title}
        </span>
        <Button
          variant="ghost"
          size="xs"
          render={
            <a href={url} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              Open full size
            </a>
          }
        />
      </figcaption>
      <iframe
        src={url}
        title={page.title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        className="h-120 w-full bg-white"
      />
    </figure>
  )
}

/** The pages a bot published with `page_publish`, each in a sandboxed frame. Nothing when none. */
export function PublishedPages({
  pages,
  className,
}: {
  pages: readonly PageRef[] | undefined
  className?: string
}) {
  if (!pages || pages.length === 0) return null

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {pages.map((page) => (
        <PublishedPage key={page.id} page={page} />
      ))}
    </div>
  )
}
