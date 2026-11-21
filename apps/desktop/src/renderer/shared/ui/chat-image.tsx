import { imageSource } from "@/shared/lib/image-source"
import { ExternalLink, FileImage } from "@/shared/ui/icons"

import { ZoomableImage } from "./image-viewer"

/**
 * An image in a message. The app's own, `data:` and `blob:` images show at once; one on another
 * site (a model can write any URL) is a placeholder naming its host, and opens only when the
 * reader asks — nothing is requested from that site before then. The page's policy keeps remote
 * images out of the window itself, so it opens in the browser.
 */
export function ChatImage({ src, alt }: { src: string; alt: string }) {
  const source = imageSource(src, window.location.origin)

  if (source.kind === "inline") return <ZoomableImage src={src} alt={alt} />

  return (
    <span className="my-2 inline-flex max-w-full items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
      <FileImage aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 truncate">
        {alt ? `${alt} · ` : "Image · "}
        {source.host}
      </span>
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline"
      >
        Open image
        <ExternalLink aria-hidden="true" className="size-3" />
      </a>
    </span>
  )
}
