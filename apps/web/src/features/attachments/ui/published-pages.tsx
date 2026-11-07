import { PageFrameMessage, type PageRef, type PageThemeMessage } from "@kriyabot/protocol/pages"
import { cn } from "cn"
import { Maximize2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { useAppearance } from "@/shared/hooks/use-appearance"
import { useEventListener } from "@/shared/hooks/use-event-listener"
import { Button } from "@/shared/ui/button"

import { pageUrl } from "../model/page-url"

/** Height before the page reports its own, and the most it may take before it scrolls inside. */
const START_HEIGHT = 160
const MAX_HEIGHT = 4000

/**
 * One published page, drawn straight on the chat background: no card or title bar, as tall as
 * its content (the page reports its height), in the chat's light or dark look. A button on hover
 * opens it full size. `sandbox="allow-scripts"` without `allow-same-origin` keeps its script in an
 * opaque origin, away from the app's cookies and DOM; the server's `PAGE_CSP` says the same.
 */
function PublishedPage({ page }: { page: PageRef }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const appearance = useAppearance()
  // The first appearance rides in the URL so the page paints in it; later switches are messages.
  const [src] = useState(() => pageUrl(page.id, appearance))
  const [height, setHeight] = useState<number | null>(null)

  useEventListener(
    "message",
    (event) => {
      if (event.source !== frame.current?.contentWindow) return

      const message = PageFrameMessage.safeParse(event.data)

      if (!message.success) return

      if (message.data.kriya === "size") {
        setHeight(Math.min(MAX_HEIGHT, Math.ceil(message.data.height)))

        return
      }

      window.open(message.data.url, "_blank", "noopener,noreferrer")
    },
    { target: typeof window === "undefined" ? undefined : window },
  )

  useEffect(() => {
    const message: PageThemeMessage = { kriya: "theme", appearance }

    frame.current?.contentWindow?.postMessage(message, "*")
  }, [appearance])

  return (
    <figure className="group/page relative -mx-2">
      <iframe
        ref={frame}
        src={src}
        title={page.title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        style={{ height: height ?? START_HEIGHT }}
        // A page whose script never reports still shows, at the starting height.
        onLoad={() => setHeight((current) => current ?? START_HEIGHT)}
        className={cn(
          "block w-full border-0 bg-transparent transition-opacity duration-150",
          height === null ? "opacity-0" : "opacity-100",
        )}
      />
      <Button
        variant="secondary"
        size="icon-xs"
        aria-label={`Open ${page.title} full size`}
        title="Open full size"
        className="absolute top-2 right-2 opacity-0 shadow-sm transition-opacity duration-150 group-hover/page:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        render={
          <a href={pageUrl(page.id)} target="_blank" rel="noopener noreferrer">
            <Maximize2 aria-hidden="true" />
          </a>
        }
      />
    </figure>
  )
}

/** The pages a bot published with `page_publish`, each framed in the reply. Nothing when none. */
export function PublishedPages({
  pages,
  className,
}: {
  pages: readonly PageRef[] | undefined
  className?: string
}) {
  if (!pages || pages.length === 0) return null

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {pages.map((page) => (
        <PublishedPage key={page.id} page={page} />
      ))}
    </div>
  )
}
