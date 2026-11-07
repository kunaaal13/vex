import { cn } from "cn"
import { Download, ExternalLink, Maximize, RotateCw, Scan, X, ZoomIn, ZoomOut } from "lucide-react"
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  type WheelEvent,
} from "react"

import { Button } from "./button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog"

const MIN_SCALE = 0.05
const MAX_SCALE = 8
const STEP = 1.25

/** Where the image sits: `scale` 1 is actual pixels; `x`/`y` offset its centre from the stage's. */
interface View {
  scale: number
  x: number
  y: number
  rotation: number
  /** Following the stage size (fit) until the user zooms or pans. */
  fit: boolean
}

const clamp = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

/** An image that opens full size in the viewer on double-click (or Enter when focused). */
export function ZoomableImage({
  src,
  alt,
  className,
}: {
  src: string
  alt: string
  className?: string
}) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        title="Double-click to enlarge"
        className="my-2 block max-w-full cursor-zoom-in rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onDoubleClick={() => setOpen(true)}
        // A keyboard press arrives as a click with no pointer detail.
        onClick={(event) => event.detail === 0 && setOpen(true)}
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className={cn("max-h-[32rem] w-auto max-w-full rounded-lg border", className)}
        />
      </button>
      <ImageViewer src={src} alt={alt} open={open} onOpenChange={setOpen} />
    </>
  )
}

/** Full-screen image viewer: wheel or pinch to zoom, drag to pan, double-click to toggle zoom. */
export function ImageViewer({
  src,
  alt,
  open,
  onOpenChange,
}: {
  src: string
  alt: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="grid h-[calc(100svh-2rem)] max-w-[calc(100vw-2rem)] grid-rows-[auto_1fr] gap-0 overflow-hidden p-0 sm:max-w-[calc(100vw-2rem)]"
      >
        <DialogDescription className="sr-only">
          Scroll or pinch to zoom, drag to move, double-click to zoom in or out. Plus, minus and 0
          zoom from the keyboard; R rotates.
        </DialogDescription>
        {open ? <Stage src={src} alt={alt} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function Stage({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0, rotation: 0, fit: true })

  /** The scale that fits the (rotated) image inside the stage, never above actual size. */
  function fitScale(rotation = view.rotation): number {
    const box = stage.current?.getBoundingClientRect()

    if (!box || !natural) return 1

    const sideways = rotation % 180 !== 0
    const width = sideways ? natural.height : natural.width
    const height = sideways ? natural.width : natural.height

    return clamp(Math.min((box.width - 32) / width, (box.height - 32) / height, 1))
  }

  // Keep a fitted image fitted when the window resizes.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      setView((current) => (current.fit ? { ...current, scale: fitScale(), x: 0, y: 0 } : current))
    })

    if (stage.current && natural) observer.observe(stage.current)

    return () => observer.disconnect()
  })

  /** Zooms to `scale`, keeping the point at (`px`, `py`) from the stage centre where it is. */
  function zoomTo(scale: number, px = 0, py = 0) {
    setView((current) => {
      const next = clamp(scale)
      const ratio = next / current.scale

      return {
        ...current,
        scale: next,
        x: px - (px - current.x) * ratio,
        y: py - (py - current.y) * ratio,
        fit: false,
      }
    })
  }

  function fromCentre(clientX: number, clientY: number): [number, number] {
    const box = stage.current?.getBoundingClientRect()

    return box ? [clientX - box.left - box.width / 2, clientY - box.top - box.height / 2] : [0, 0]
  }

  const fit = () => setView((current) => ({ ...current, scale: fitScale(), x: 0, y: 0, fit: true }))

  const rotate = () =>
    setView((current) => {
      const rotation = (current.rotation + 90) % 360

      return { ...current, rotation, scale: fitScale(rotation), x: 0, y: 0, fit: true }
    })

  function onWheel(event: WheelEvent<HTMLDivElement>) {
    // Trackpad pinch arrives as ctrl+wheel with small deltas; a mouse wheel as larger steps.
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015))

    zoomTo(view.scale * factor, ...fromCentre(event.clientX, event.clientY))
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: view.x, y: view.y, startX: event.clientX, startY: event.clientY }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current

    if (!start) return

    setView((current) => ({
      ...current,
      x: start.x + event.clientX - start.startX,
      y: start.y + event.clientY - start.startY,
      fit: false,
    }))
  }

  function onDoubleClick(event: { clientX: number; clientY: number }) {
    const fitted = fitScale()

    if (view.scale > fitted * 1.05) fit()
    else zoomTo(Math.max(fitted * 2.5, 1), ...fromCentre(event.clientX, event.clientY))
  }

  const zoomBy = (factor: number) =>
    setView((current) => ({ ...current, scale: clamp(current.scale * factor), fit: false }))

  // Shortcuts while the viewer is open; each one also has a toolbar button.
  useEffect(() => {
    const actions: Record<string, () => void> = {
      "+": () => zoomBy(STEP),
      "=": () => zoomBy(STEP),
      "-": () => zoomBy(1 / STEP),
      "0": fit,
      "1": () => zoomTo(1),
      r: rotate,
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      const action = actions[event.key]

      if (action && !event.metaKey && !event.ctrlKey) {
        event.preventDefault()
        action()
      }
    }

    document.addEventListener("keydown", onKey)

    return () => document.removeEventListener("keydown", onKey)
  })

  const name = src.split("/").at(-1) ?? "image"

  return (
    <>
      <header className="flex items-center gap-1 border-b px-3 py-2">
        <DialogTitle className="min-w-0 flex-1 truncate text-sm font-medium">
          {alt || name}
        </DialogTitle>
        <ToolbarButton label="Zoom out (−)" onClick={() => zoomBy(1 / STEP)}>
          <ZoomOut aria-hidden="true" />
        </ToolbarButton>
        <Button
          variant="ghost"
          size="sm"
          className="w-16 tabular-nums"
          title="Fit to screen (0)"
          onClick={fit}
        >
          {Math.round(view.scale * 100)}%
        </Button>
        <ToolbarButton label="Zoom in (+)" onClick={() => zoomBy(STEP)}>
          <ZoomIn aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton label="Fit to screen (0)" onClick={fit}>
          <Maximize aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton label="Actual size (1)" onClick={() => zoomTo(1)}>
          <span className="text-xs font-semibold tabular-nums" aria-hidden="true">
            1:1
          </span>
        </ToolbarButton>
        <ToolbarButton label="Rotate (R)" onClick={rotate}>
          <RotateCw aria-hidden="true" />
        </ToolbarButton>
        <Button asChild variant="ghost" size="icon-sm" title="Download" aria-label="Download">
          <a href={src} download={name}>
            <Download aria-hidden="true" />
          </a>
        </Button>
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          title="Open in a new tab"
          aria-label="Open in a new tab"
        >
          <a href={src} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
        <ToolbarButton label="Close (Esc)" onClick={onClose}>
          <X aria-hidden="true" />
        </ToolbarButton>
      </header>
      {/* The stage takes wheel and drag; every action also has a toolbar button. */}
      <div
        ref={stage}
        className="relative cursor-grab touch-none overflow-hidden bg-muted/40 select-none focus-visible:outline-none active:cursor-grabbing"
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          drag.current = null
        }}
        onDoubleClick={onDoubleClick}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="absolute top-1/2 left-1/2 max-w-none"
          style={{
            width: natural?.width,
            height: natural?.height,
            visibility: natural ? "visible" : "hidden",
            transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) rotate(${view.rotation}deg) scale(${view.scale})`,
          }}
          onLoad={(event) => {
            const image = event.currentTarget
            const size = { width: image.naturalWidth, height: image.naturalHeight }
            const box = stage.current?.getBoundingClientRect()
            const scale = box
              ? clamp(Math.min((box.width - 32) / size.width, (box.height - 32) / size.height, 1))
              : 1

            setNatural(size)
            setView({ scale, x: 0, y: 0, rotation: 0, fit: true })
          }}
        />
      </div>
    </>
  )
}

function ToolbarButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button variant="ghost" size="icon-sm" title={label} aria-label={label} onClick={onClick}>
      {children}
    </Button>
  )
}
