import { cn } from "cn"
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  type WheelEvent,
} from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import { Download, RotateCw, X, ZoomIn, ZoomOut } from "@/shared/ui/icons"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog"
import { IconTooltip } from "./tooltip"
import { touchTargetClassName } from "./touch-target"

const MIN_SCALE = 0.05
const MAX_SCALE = 8
const STEP = 1.25
/** How far an arrow key pans the image, and how far with Shift. */
const PAN_STEP = 40
const PAN_STEP_LARGE = 200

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
        className="my-2 block max-w-full cursor-zoom-in rounded-lg focus-visible:focus-ring"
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
  name,
  open,
  onOpenChange,
}: {
  src: string
  alt: string
  /** The downloaded file's name; the last part of `src` when absent. */
  name?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // The image overlay: the whole screen dims and the image floats, framed, in the middle.
        className="fixed inset-0 top-0 left-0 grid h-svh max-h-none w-screen max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-none border-0 bg-scrim p-0 shadow-none sm:max-w-none"
      >
        <DialogDescription className="sr-only">
          Scroll or pinch to zoom, drag or use the arrow keys to move (Shift moves further),
          double-click to zoom in or out. Plus, minus and 0 zoom from the keyboard; R rotates.
        </DialogDescription>
        {open ? (
          <Stage src={src} alt={alt} name={name} onClose={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function Stage({
  src,
  alt,
  name = src.split("/").at(-1) ?? "image",
  onClose,
}: {
  src: string
  alt: string
  name?: string | undefined
  onClose: () => void
}) {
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

  const pan = (dx: number, dy: number) =>
    setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy, fit: false }))

  const zoomBy = (factor: number) =>
    setView((current) => ({ ...current, scale: clamp(current.scale * factor), fit: false }))

  // Shortcuts while the viewer is open; each one also has a toolbar button.
  const actions = new Map<string, () => void>([
    ["+", () => zoomBy(STEP)],
    ["=", () => zoomBy(STEP)],
    ["-", () => zoomBy(1 / STEP)],
    ["0", fit],
    ["1", () => zoomTo(1)],
    ["r", rotate],
  ])

  // Arrow keys pan, so moving a zoomed image never needs a drag (WCAG 2.1.1, 2.5.7).
  const pans = new Map<string, readonly [number, number]>([
    ["ArrowLeft", [1, 0]],
    ["ArrowRight", [-1, 0]],
    ["ArrowUp", [0, 1]],
    ["ArrowDown", [0, -1]],
  ])

  useEventListener("keydown", (event) => {
    const direction = pans.get(event.key)

    if (direction && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const step = event.shiftKey ? PAN_STEP_LARGE : PAN_STEP

      event.preventDefault()
      pan(direction[0] * step, direction[1] * step)

      return
    }

    const action = actions.get(event.key)

    if (action && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      action()
    }
  })

  return (
    <>
      <DialogTitle className="sr-only">{alt || name}</DialogTitle>
      {/* The stage takes wheel and drag; every action also has a button in the bar below. */}
      <div
        ref={stage}
        className="relative cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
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
          className="absolute top-1/2 left-1/2 max-w-none rounded-lg border border-white/10 shadow-dialog"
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
              ? clamp(
                  Math.min((box.width * 0.92) / size.width, (box.height * 0.82) / size.height, 1),
                )
              : 1

            setNatural(size)
            setView({ scale, x: 0, y: 0, rotation: 0, fit: true })
          }}
        />
        <IconTooltip label="Close (Esc)" side="bottom">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={cn(
              touchTargetClassName,
              "absolute top-4 right-4 grid size-9 cursor-pointer place-items-center rounded-full bg-black/55 text-white/80 backdrop-blur-md transition-colors hover:bg-white/20 hover:text-white focus-visible:focus-ring",
            )}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </IconTooltip>
        <div className="pointer-events-none absolute inset-x-0 bottom-5 grid justify-items-center gap-2">
          <p className="max-w-[80vw] truncate text-xs text-white/60">{alt || name}</p>
          <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/10 bg-black/55 p-1 text-white/80 backdrop-blur-md">
            <BarButton label="Zoom out" shortcut="-" onClick={() => zoomBy(1 / STEP)}>
              <ZoomOut aria-hidden="true" />
            </BarButton>
            <IconTooltip label="Fit to screen (0)">
              <button
                type="button"
                onClick={fit}
                // Named for its action; the zoom level it shows stays in the name.
                aria-label={`Fit to screen, ${Math.round(view.scale * 100)}%`}
                className={cn(
                  touchTargetClassName,
                  "h-7 min-w-14 cursor-pointer rounded-full px-2 text-xs tabular-nums hover:bg-white/10 focus-visible:focus-ring",
                )}
              >
                {Math.round(view.scale * 100)}%
              </button>
            </IconTooltip>
            <BarButton label="Zoom in" shortcut="+" onClick={() => zoomBy(STEP)}>
              <ZoomIn aria-hidden="true" />
            </BarButton>
            <span className="mx-1 h-4 w-px bg-white/15" aria-hidden="true" />
            <BarButton label="Rotate" shortcut="R" onClick={rotate}>
              <RotateCw aria-hidden="true" />
            </BarButton>
            <IconTooltip label="Download">
              <a
                href={src}
                download={name}
                aria-label="Download"
                className={cn(
                  touchTargetClassName,
                  "grid size-7 place-items-center rounded-full hover:bg-white/10 focus-visible:focus-ring [&_svg]:size-3.5",
                )}
              >
                <Download aria-hidden="true" />
              </a>
            </IconTooltip>
          </div>
        </div>
      </div>
    </>
  )
}

/** A round button in the viewer's floating bar. */
function BarButton({
  label,
  shortcut,
  onClick,
  children,
}: {
  /** The action, as the button's name ("Zoom out"). */
  label: string
  /** The key that does the same, shown in the tooltip. */
  shortcut: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <IconTooltip label={`${label} (${shortcut})`}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-keyshortcuts={shortcut}
        className={cn(
          touchTargetClassName,
          "grid size-7 cursor-pointer place-items-center rounded-full hover:bg-white/10 focus-visible:focus-ring [&_svg]:size-3.5",
        )}
      >
        {children}
      </button>
    </IconTooltip>
  )
}
