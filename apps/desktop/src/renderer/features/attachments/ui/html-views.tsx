import { frameView, VIEW_FRAME_PATH } from "@kriyabot/attachments/view-frame"
import {
  type HtmlView,
  type ViewContentMessage,
  ViewFrameMessage,
  type ViewResultMessage,
  type ViewThemeMessage,
  VIEW_METHODS,
} from "@kriyabot/protocol/html-view"
import { cn } from "cn"
import { useEffect, useRef, useState } from "react"

import { useAppearance } from "@/shared/hooks/use-appearance"
import { useEventListener } from "@/shared/hooks/use-event-listener"

/** Height before the view reports its own, and the most it may take before it scrolls inside. */
const START_HEIGHT = 160
const MAX_HEIGHT = 4000

/**
 * One view a bot rendered, drawn straight on the chat background: no card or title bar, as tall
 * as its content (the view reports its height), in the chat's light or dark look. The view frame
 * page (`VIEW_FRAME_PATH`) with `sandbox="allow-scripts"` and no `allow-same-origin` runs its
 * script in an opaque origin, away from the app's cookies, storage and DOM; the page's own policy
 * lets it load chart libraries from the CDN and blocks fetches and beacons.
 */
function HtmlViewFrame({ view }: { view: HtmlView }) {
  const frame = useRef<HTMLIFrameElement>(null)

  const appearance = useAppearance()

  const [height, setHeight] = useState<number | null>(null)

  useEventListener(
    "message",
    (event) => {
      const target = frame.current?.contentWindow

      if (!target || event.source !== target) return

      const message = ViewFrameMessage.safeParse(event.data)

      if (!message.success) return

      // Framed in the appearance of the moment, so the view paints in it; later switches are messages.
      if (message.data.method === VIEW_METHODS.ready) {
        const content: ViewContentMessage = {
          jsonrpc: "2.0",
          method: VIEW_METHODS.content,
          params: { html: frameView(view.html, appearance) },
        }

        target.postMessage(content, "*")

        return
      }

      if (message.data.method === VIEW_METHODS.size) {
        setHeight(Math.min(MAX_HEIGHT, Math.ceil(message.data.params.height)))

        return
      }

      // A view's script can post a link request by itself; only a click the user just made opens one.
      const clicked = document.activeElement === frame.current && navigator.userActivation.isActive

      if (clicked) window.open(message.data.params.url, "_blank", "noopener,noreferrer")

      const result: ViewResultMessage = { jsonrpc: "2.0", id: message.data.id, result: {} }

      target.postMessage(result, "*")
    },
    { target: typeof window === "undefined" ? undefined : window },
  )

  useEffect(() => {
    const message: ViewThemeMessage = {
      jsonrpc: "2.0",
      method: VIEW_METHODS.context,
      params: { theme: appearance },
    }

    frame.current?.contentWindow?.postMessage(message, "*")
  }, [appearance])

  return (
    <iframe
      ref={frame}
      src={VIEW_FRAME_PATH}
      title={view.title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      style={{ height: height ?? START_HEIGHT }}
      // A view whose script never reports still shows, at the starting height.
      onLoad={() => setHeight((current) => current ?? START_HEIGHT)}
      className={cn(
        "-mx-2 block w-[calc(100%+1rem)] border-0 bg-transparent transition-opacity duration-150",
        height === null ? "opacity-0" : "opacity-100",
      )}
    />
  )
}

/** The views a bot rendered with `render_html`, each framed in the reply. Nothing when none. */
export function HtmlViews({
  views,
  className,
}: {
  views: readonly HtmlView[]
  className?: string
}) {
  if (views.length === 0) return null

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {views.map((view) => (
        // A view has no id of its own; a reply never shows the same title and size twice.
        <HtmlViewFrame key={`${view.title}:${view.html.length}`} view={view} />
      ))}
    </div>
  )
}
