import {
  type HtmlView,
  type ViewAppearance,
  type ViewContentMessage,
  ViewFrameMessage,
  type ViewResultMessage,
  type ViewThemeMessage,
  VIEW_METHODS,
} from "@vex/core/attachments/html-view-schema"
import { frameView, VIEW_FRAME_PATH, viewFileName } from "@vex/core/attachments/view-frame"
import { cn } from "cn"
import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from "react"

import { useAppearance } from "@/shared/hooks/use-appearance"
import { useEventListener } from "@/shared/hooks/use-event-listener"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { Button } from "@/shared/ui/button"
import { CopyButton } from "@/shared/ui/copy-button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog"
import { Download, Maximize2, RefreshCw, X, ZoomIn, ZoomOut } from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

/** Height before the view reports its own, and the most it may take inline before it scrolls. */
const START_HEIGHT = 160
const MAX_HEIGHT = 4000

/** Full-screen zoom steps, as fractions of actual size. */
const ZOOMS: readonly number[] = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

/**
 * One sandboxed frame running a view: the view frame page (`VIEW_FRAME_PATH`) with
 * `sandbox="allow-scripts"` and no `allow-same-origin` runs its script in an opaque origin, away
 * from the app's cookies, storage and DOM; the page's own policy lets it load the pinned chart
 * libraries and blocks fetches and beacons. Reports the view's content height.
 */
function ViewFrame({
  view,
  onHeight,
  onEscape,
  className,
  style,
}: {
  view: HtmlView
  onHeight: (height: number) => void
  onEscape?: () => void
  className?: string
  style?: CSSProperties
}) {
  const appearance = useAppearance()

  const frame = useRef<HTMLIFrameElement>(null)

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
        onHeight(Math.ceil(message.data.params.height))

        return
      }

      if (message.data.method === VIEW_METHODS.escape) {
        onEscape?.()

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
      style={style}
      className={cn("block border-0 bg-transparent", className)}
    />
  )
}

/** Saves the view as one HTML file, framed in `appearance` so it opens in a browser as it looks here. */
function downloadView(view: HtmlView, appearance: ViewAppearance) {
  const blob = new Blob([frameView(view.html, appearance)], { type: "text/html" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")

  link.href = url
  link.download = viewFileName(view.title)
  link.click()
  // The download has its own copy of the bytes by the next task.
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** A ghost icon button with a tooltip naming it. */
function ToolButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactElement
}) {
  return (
    <IconTooltip label={label}>
      <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </IconTooltip>
  )
}

/** Copy, download and reload: the actions both the inline bar and the full-screen bar carry. */
function ViewActions({ view, onReload }: { view: HtmlView; onReload: () => void }) {
  const appearance = useAppearance()

  return (
    <>
      <CopyButton text={view.html} label="Copy HTML" />
      <ToolButton label="Download" onClick={() => downloadView(view, appearance)}>
        <Download aria-hidden="true" />
      </ToolButton>
      <ToolButton label="Reload" onClick={onReload}>
        <RefreshCw aria-hidden="true" />
      </ToolButton>
    </>
  )
}

/**
 * The view full screen: a thin bar (title, zoom, copy, download, reload, close) over the view at
 * reading width, scrolling when taller than the screen. It is a fresh frame, so the view starts
 * over.
 */
function ViewFullScreen({
  view,
  open,
  onOpenChange,
}: {
  view: HtmlView
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [zoom, setZoom] = useState(1)
  const [height, setHeight] = useState(START_HEIGHT)
  const [generation, setGeneration] = useState(0)

  const step = ZOOMS.indexOf(zoom)
  const zoomTo = (index: number) =>
    setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, index))] ?? 1)

  // Plain keys: the app menu keeps Command plus and minus for zooming the whole window.
  useHotkey("=", () => zoomTo(step + 1), { enabled: open })
  useHotkey("+", () => zoomTo(step + 1), { enabled: open })
  useHotkey("-", () => zoomTo(step - 1), { enabled: open })
  useHotkey("0", () => setZoom(1), { enabled: open })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="fixed inset-0 top-0 left-0 flex h-svh max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 bg-background p-0 shadow-none sm:max-w-none"
      >
        <DialogDescription className="sr-only">
          The view full screen. Plus and minus zoom, 0 shows actual size; Escape closes.
        </DialogDescription>
        {/* On macOS the window's traffic lights sit over this bar's left end, so the title starts
            after them; the bar drags the window like the app's own header rows. */}
        <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3 text-muted-foreground [-webkit-app-region:drag] in-data-[desktop=darwin]:pl-[calc(var(--desktop-traffic-lights-width)+12px)] [&_button]:[-webkit-app-region:no-drag]">
          <DialogTitle className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {view.title}
          </DialogTitle>
          <ToolButton label="Zoom out (−)" onClick={() => zoomTo(step - 1)}>
            <ZoomOut aria-hidden="true" />
          </ToolButton>
          <IconTooltip label="Actual size (0)">
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="h-6 min-w-11 cursor-pointer rounded-sm text-xs tabular-nums hover:bg-hover hover:text-foreground focus-visible:focus-ring pointer-coarse:min-h-11"
            >
              {Math.round(zoom * 100)}%
            </button>
          </IconTooltip>
          <ToolButton label="Zoom in (+)" onClick={() => zoomTo(step + 1)}>
            <ZoomIn aria-hidden="true" />
          </ToolButton>
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <ViewActions view={view} onReload={() => setGeneration((current) => current + 1)} />
          <ToolButton label="Close (Esc)" onClick={() => onOpenChange(false)}>
            <X aria-hidden="true" />
          </ToolButton>
        </div>
        {/* The view on a dotted canvas, in a card at reading width, centred. */}
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-size-[16px_16px]">
          <div className="mx-auto w-full max-w-4xl px-6 py-10">
            {/* The frame lays out at 1/zoom of the card and is scaled back up to fill it. */}
            <div
              className="overflow-hidden rounded-xl border bg-background p-4"
              style={{ height: height * zoom + 32 }}
            >
              {open ? (
                <ViewFrame
                  key={generation}
                  view={view}
                  onHeight={setHeight}
                  onEscape={() => onOpenChange(false)}
                  style={{
                    width: `${100 / zoom}%`,
                    height,
                    transform: `scale(${zoom})`,
                    transformOrigin: "0 0",
                  }}
                />
              ) : null}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * One view a bot rendered, drawn straight on the chat background: no card or title bar, as tall
 * as its content, in the chat's light or dark look. A small bar shows on hover: full screen, copy
 * HTML, download and reload.
 */
function HtmlViewFrame({ view }: { view: HtmlView }) {
  const [height, setHeight] = useState<number | null>(null)
  const [generation, setGeneration] = useState(0)
  const [fullScreen, setFullScreen] = useState(false)

  return (
    <div className="group/view relative">
      <ViewFrame
        key={generation}
        view={view}
        onHeight={(next) => setHeight(Math.min(MAX_HEIGHT, next))}
        style={{ height: height ?? START_HEIGHT }}
        className={cn(
          "-mx-2 w-[calc(100%+1rem)] transition-opacity duration-150",
          height === null ? "opacity-0" : "opacity-100",
        )}
      />
      <div className="absolute top-1 right-0 flex items-center gap-0.5 rounded-lg border bg-popover p-0.5 opacity-0 shadow-control transition-opacity duration-150 group-hover/view:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        <ToolButton label="Full screen" onClick={() => setFullScreen(true)}>
          <Maximize2 aria-hidden="true" />
        </ToolButton>
        <ViewActions view={view} onReload={() => setGeneration((current) => current + 1)} />
      </div>
      <ViewFullScreen view={view} open={fullScreen} onOpenChange={setFullScreen} />
    </div>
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
