/**
 * The dotted orb: the app's own mark — the engine's `composing` orb at the Dock
 * icon's options (`apps/desktop/src/main/app-icon.ts`) — scaled to the hero and
 * painted on a 2D canvas.
 *
 * The mark rests in this state, alive, and the metal disc is the state it enters
 * when a person acts. This module also paints the frame that changes one into
 * the other: while `p < 1` the dots are cut from the metal surface itself, so the
 * mark changes substance rather than swapping pictures. Nothing here owns a
 * clock — the caller paints, so one clock drives both surfaces.
 */
import { MODE_FRAMES, paint, resolvePreset, type Dot } from "thinking-orbs/engine"

export interface Orb {
  canvas: HTMLCanvasElement
  /**
   * Paint the orb at melt `p` (1 = the resting orb, 0 = pure metal) and clock `t`
   * in seconds. While `p < 1` and `source` is given, the dots are cut from that
   * surface, so the metal is what the dots are made of until they settle to ink.
   */
  draw(p: number, t: number, source: HTMLCanvasElement | null): void
  destroy(): void
}

/** The engine draws in a 64-unit box; the canvas scales it to CSS pixels. */
const UNITS = 64
const RADIUS = UNITS / 2
/**
 * The metal disc's mask cuts at 0.448 of the box geometrically, but its painted silhouette
 * — what the eye and the capture see — ends at 0.458, so the orb's field is scaled to that
 * number instead: its outer dots carry the same edge as the disc, and the two states hold
 * one size.
 */
const FILL = 1.172
/** Where the Dock icon starts its phase, so the hero opens on the same frame. */
const START = 0.6

function smoothstep(from: number, to: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))

  return t * t * (3 - 2 * t)
}

export function startOrb(host: HTMLElement): Orb | null {
  const canvas = document.createElement("canvas")
  const probe = canvas.getContext("2d")

  if (!probe) return null

  const context = probe

  canvas.className = "mark-canvas mark-orb-canvas"
  host.append(canvas)

  const preset = resolvePreset("composing", UNITS)
  const opts = {
    ...preset.opts,
    rBase: (preset.opts.rBase ?? 0) * 1.22,
    rDepth: (preset.opts.rDepth ?? 0) * 1.22,
  }
  const frameOf = MODE_FRAMES[preset.mode]
  const dark = matchMedia("(prefers-color-scheme: dark)")
  let last: [number, number, HTMLCanvasElement | null] = [1, 0, null]

  function shape(p: number, t: number): Dot[] {
    const { dots } = frameOf(UNITS, START + t * preset.speed, opts)
    const grow = smoothstep(0.02, 0.78, p)
    const ink = smoothstep(0.42, 0.96, p)
    const shaped: Dot[] = []

    for (const dot of dots) {
      shaped.push({
        ...dot,
        x: RADIUS + (dot.x - RADIUS) * FILL,
        y: RADIUS + (dot.y - RADIUS) * FILL,
        r: dot.r * FILL * (0.16 + 0.84 * grow),
        a: (dot.a ?? 1) * ink,
      })
    }

    shaped.sort((left, right) => left.z - right.z)

    return shaped
  }

  function draw(p: number, t: number, source: HTMLCanvasElement | null) {
    const width = host.clientWidth

    if (!width) return

    last = [p, t, source]

    const pixels = Math.round(width * Math.min(devicePixelRatio || 1, 2))

    if (canvas.width !== pixels || canvas.height !== pixels) {
      canvas.width = pixels
      canvas.height = pixels
    }

    context.setTransform(pixels / UNITS, 0, 0, pixels / UNITS, 0, 0)
    context.clearRect(0, 0, UNITS, UNITS)

    if (!(p > 0.001)) return

    const dots = shape(p, t)

    if (source && p < 0.995) {
      context.drawImage(source, 0, 0, UNITS, UNITS)
      context.globalCompositeOperation = "destination-in"
      context.beginPath()

      for (const dot of dots) {
        context.moveTo(dot.x + dot.r, dot.y)
        context.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2)
      }

      context.fillStyle = "#fff"
      context.fill()
      context.globalCompositeOperation = "source-over"
    }

    paint(context, dots, dark.matches, 0)
  }

  function repaint() {
    draw(last[0], last[1], last[2])
  }

  dark.addEventListener("change", repaint)

  const resize = new ResizeObserver(repaint)

  resize.observe(host)

  return {
    canvas,
    draw,
    destroy() {
      resize.disconnect()
      dark.removeEventListener("change", repaint)
      canvas.remove()
    },
  }
}
