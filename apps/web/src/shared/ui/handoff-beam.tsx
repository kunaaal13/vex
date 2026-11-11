// A light along the bottom edge of a host that listens, thinks and speaks. Adapted from the
// "Handoff Beam" component (Bjork UI) to our conventions and colours.

import { isArray, isFn } from "@kriyabot/shared/guards"
import { cn } from "cn"
import { useReducedMotion } from "motion/react"
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react"

import { useBjorkTone } from "@/shared/hooks/use-bjork-tone"
import { useElementSize } from "@/shared/hooks/use-element-size"
import { useVisibleLoop } from "@/shared/hooks/use-visible-loop"
import { beamColors, type BjorkTone } from "@/shared/lib/handoff-beam/palette"
import { valueNoise1D } from "@/shared/lib/handoff-beam/random"
import { type SpringConfig, type SpringState, stepSpring } from "@/shared/lib/handoff-beam/spring"

import { LiveRegion } from "./live-region"

/** What the beam shows: resting, hearing the user, working, or answering. */
export type BeamPhase = "idle" | "listening" | "thinking" | "speaking"

/** A level 0..1, or a getter returning one level or [low, mid, high] bands. */
export type BeamLevel = number | (() => number | [number, number, number])

const DEFAULT_LABELS: Record<BeamPhase, string> = {
  idle: "Idle",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
}

const PHASE_INDEX: Record<BeamPhase, number> = { idle: 0, listening: 1, thinking: 2, speaking: 3 }

// Every phase is a weight on one critically damped spring, so changes morph and never swap.
const MORPH: SpringConfig = { stiffness: 64, damping: 16, mass: 1 }

// Per phase (idle, listening, thinking, speaking): span as a share of the width, resting
// brightness, and the extra brightness the voice level adds.
const SPAN = [0.16, 0.6, 0.3, 0.5]

const BRIGHT = [0.42, 0.55, 0.85, 0.62]

const BRIGHT_GAIN = [0, 0.45, 0, 0.35]

const POINTS = 96

const RAMP = 96

const SHIMMER_S = 1.5

const SHIMMER_W = 0.22

const IDLE_BREATH_HZ = 0.2

const LISTEN_FLOOR = 0.07

const DPR_CAP = 2

const STATIC_CLOCK = 0.8

const STATIC_RAW: [number, number, number] = [0.6, 0.45, 0.3]

const subscribeNoop = () => () => {}

const getMounted = () => true

const getServerMounted = () => false

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

function smoothstep01(u: number): number {
  const c = clamp01(u)

  return c * c * (3 - 2 * c)
}

/** Raised cosine in cycles: 0 to 1, crest at whole numbers. */
const bump = (p: number) => 0.5 + 0.5 * Math.cos(2 * Math.PI * p)

function hexToRgb(hex: string, out: Float32Array, at: number) {
  let h = hex.trim().replace("#", "")

  if (h.length === 3) h = `${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`

  const n = Number.parseInt(h.slice(0, 6), 16)

  const ok = Number.isFinite(n)

  out[at] = ok ? (n >> 16) & 255 : 242
  out[at + 1] = ok ? (n >> 8) & 255 : 97
  out[at + 2] = ok ? n & 255 : 45
}

interface PaletteSpec {
  key: string
  core: string[]
  edge: string[]
  glow: number
  gain: number
}

/** Our brand accent in the middle, its softer tint toward the ends; firmer on light surfaces. */
function resolvePalette(tone: BjorkTone): PaletteSpec {
  const { accent, accentSoft } = beamColors(tone)

  const dark = tone === "dark"

  return {
    key: `${tone}:${accent}:${accentSoft}`,
    core: [accent, accent, accentSoft, accent],
    edge: [accent, accentSoft, accent, accentSoft],
    glow: dark ? 1 : 0.6,
    gain: dark ? 1 : 1.7,
  }
}

interface Engine {
  w: [SpringState, SpringState, SpringState, SpringState]
  env: Float32Array
  lvl: Float32Array
  raw: [number, number, number]
  clock: number
  /** Intensity eased toward the prop, so turning the beam on or off fades. */
  fade: number
  shimmerT: number
  lastPhase: BeamPhase | null
  ys: Float32Array
  win: Float32Array
  colors: Float32Array
  colorKey: string
  analyserNode: AnalyserNode | null
  buf: Uint8Array<ArrayBuffer> | null
  bins: Int32Array
  ramp: HTMLCanvasElement | null
  rampData: ImageData | null
}

interface Latest {
  phase: BeamPhase
  level: BeamLevel | undefined
  analyser: AnalyserNode | null
  reduce: boolean
  palette: PaletteSpec
  intensity: number
  center: number
  heldLevel: number
  attack: number
  release: number
  threshold: number
  sensitivity: number
  cssW: number
  cssH: number
}

function createEngine(phase: BeamPhase): Engine {
  const k = PHASE_INDEX[phase]

  const spring = (i: number): SpringState => ({ x: i === k ? 1 : 0, v: 0 })

  const win = new Float32Array(POINTS + 1)

  for (let i = 0; i <= POINTS; i++) {
    const u = (i / POINTS) * 2 - 1

    const q = 1 - u * u

    win[i] = q * q
  }

  return {
    w: [spring(0), spring(1), spring(2), spring(3)],
    env: new Float32Array(3),
    lvl: new Float32Array(3),
    raw: [0, 0, 0],
    clock: 0,
    fade: 0,
    shimmerT: 0,
    lastPhase: null,
    ys: new Float32Array(POINTS + 1),
    win,
    colors: new Float32Array(24),
    colorKey: "",
    analyserNode: null,
    buf: null,
    bins: new Int32Array(6),
    ramp: null,
    rampData: null,
  }
}

/** Fills engine.raw from a level source. */
function readLevel(e: Engine, level: BeamLevel | undefined) {
  if (level === undefined) {
    e.raw[0] = 0
    e.raw[1] = 0
    e.raw[2] = 0

    return
  }

  const sample = isFn(level) ? level() : level

  if (isArray(sample)) {
    e.raw[0] = sample[0] ?? 0
    e.raw[1] = sample[1] ?? 0
    e.raw[2] = sample[2] ?? 0

    return
  }

  e.raw[0] = sample
  e.raw[1] = sample * 0.8
  e.raw[2] = sample * 0.6
}

/** Reads low, mid and high voice bands from a live analyser. */
function readAnalyser(e: Engine, node: AnalyserNode) {
  if (e.analyserNode !== node) {
    e.analyserNode = node
    e.buf = new Uint8Array(node.frequencyBinCount)

    const binHz = node.context.sampleRate / node.fftSize

    const maxBin = node.frequencyBinCount - 1

    const range = (lo: number, hi: number) => {
      const a = Math.min(maxBin, Math.max(1, Math.ceil(lo / binHz)))

      const b = Math.min(maxBin + 1, Math.max(a + 1, Math.floor(hi / binHz)))

      return [a, b]
    }

    e.bins.set([...range(80, 300), ...range(300, 2000), ...range(2000, 6000)])
  }

  const buf = e.buf

  if (!buf) return

  node.getByteFrequencyData(buf)

  for (let b = 0; b < 3; b++) {
    const lo = e.bins[b * 2] ?? 0

    const hi = e.bins[b * 2 + 1] ?? 0

    let sum = 0

    for (let k = lo; k < hi; k++) sum += buf[k] ?? 0

    e.raw[b] = hi > lo ? sum / (hi - lo) / 255 : 0
  }
}

/** Parses the palette once per change, and makes the colour-ramp canvas once. */
function ensureColors(e: Engine, spec: PaletteSpec) {
  if (e.colorKey === spec.key) return

  for (let k = 0; k < 4; k++) {
    hexToRgb(spec.core[k] ?? "", e.colors, k * 3)
    hexToRgb(spec.edge[k] ?? "", e.colors, 12 + k * 3)
  }

  e.colorKey = spec.key

  if (!e.ramp) {
    e.ramp = document.createElement("canvas")
    e.ramp.width = RAMP
    e.ramp.height = 1
    e.rampData = e.ramp.getContext("2d")?.createImageData(RAMP, 1) ?? null
  }
}

/** Half-thickness: a plain taper (shimmerAt NaN), or a gaussian lens around the shimmer. */
function thickness(e: Engine, i: number, shimmerAt: number): number {
  const taper = e.win[i] ?? 0

  if (Number.isNaN(shimmerAt)) return 0.25 + 0.75 * Math.sqrt(taper)

  const u = (i / POINTS) * 2 - 1

  const d = (u - shimmerAt) / SHIMMER_W

  return Math.exp(-d * d) * taper
}

/** Traces a ribbon around the curve whose ends taper to a point. */
function ribbon(
  ctx: CanvasRenderingContext2D,
  e: Engine,
  x0: number,
  dx: number,
  base: number,
  half: number,
  shimmerAt: number,
) {
  ctx.beginPath()

  for (let i = 0; i <= POINTS; i++) {
    const y = base - (e.ys[i] ?? 0) - half * thickness(e, i, shimmerAt)

    if (i === 0) ctx.moveTo(x0, y)
    else ctx.lineTo(x0 + i * dx, y)
  }

  for (let i = POINTS; i >= 0; i--) {
    ctx.lineTo(x0 + i * dx, base - (e.ys[i] ?? 0) + half * thickness(e, i, shimmerAt))
  }

  ctx.closePath()
  ctx.fill()
}

/** Pixel ratio for the canvas, capped so big screens stay cheap. */
const pixelRatio = () => Math.min(window.devicePixelRatio || 1, DPR_CAP)

/**
 * Wraps a host (the composer) and lights a hairline along its bottom edge. It listens (crests
 * draw in toward the centre), thinks (a shimmer travels the line) and speaks (ripples flow out).
 * Phases morph on one spring. Canvas 2D; still under reduced motion.
 */
export function HandoffBeam({
  phase,
  level,
  analyser = null,
  children,
  radius = 32,
  reach = 22,
  intensity = 1,
  gatherOffset = 0.5,
  heldLevel = 0.45,
  attack = 70,
  release = 260,
  threshold = 0.06,
  sensitivity = 1.4,
  phaseLabels,
  tone,
  className,
}: {
  phase: BeamPhase
  level?: BeamLevel
  /** A live mic analyser; when set it drives the level. */
  analyser?: AnalyserNode | null
  children?: ReactNode
  /** Corner radius of the host, so the light is clipped to it. */
  radius?: number
  /** Height in px the light may rise into the host from its bottom edge. */
  reach?: number
  intensity?: number
  /** Horizontal centre of the light, 0 to 1. */
  gatherOffset?: number
  /** How far the thinking shimmer lifts the line, 0 to 1. */
  heldLevel?: number
  attack?: number
  release?: number
  threshold?: number
  sensitivity?: number
  phaseLabels?: Partial<Record<BeamPhase, string>>
  tone?: BjorkTone
  className?: string
}) {
  const resolvedTone = useBjorkTone(tone)

  const reducedPref = useReducedMotion()

  // Server and first client render both read "not reduced", so hydration matches.
  const mounted = useSyncExternalStore(subscribeNoop, getMounted, getServerMounted)

  const reduce = mounted && reducedPref === true

  const rootRef = useRef<HTMLDivElement>(null)

  const canvasRef = useRef<HTMLCanvasElement>(null)

  const size = useElementSize(rootRef)

  const engineRef = useRef<Engine | null>(null)

  const latest = useRef<Latest | null>(null)

  const reachEff = size.height > 0 ? Math.min(reach, size.height) : reach

  const labels = { ...DEFAULT_LABELS, ...phaseLabels }

  const frame = (dtIn: number): boolean => {
    const L = latest.current

    const canvas = canvasRef.current

    if (!L || !canvas || L.cssW <= 0 || L.cssH <= 0) return false

    engineRef.current ??= createEngine(L.phase)

    const e = engineRef.current

    const dt = L.reduce ? 0 : dtIn

    e.clock += dt
    e.fade = L.reduce ? L.intensity : e.fade + (L.intensity - e.fade) * (1 - Math.exp(-dtIn / 0.25))

    if (L.intensity === 0 && e.fade < 0.001) {
      e.fade = 0
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height)

      return false
    }

    const t = L.reduce ? STATIC_CLOCK : e.clock

    const phaseNow = L.phase

    // Each thought starts at the left.
    if (phaseNow === "thinking" && e.lastPhase !== "thinking") e.shimmerT = 0

    e.lastPhase = phaseNow

    const target = PHASE_INDEX[phaseNow]

    e.w.forEach((spring, k) => {
      if (!L.reduce) {
        stepSpring(spring, k === target ? 1 : 0, MORPH, dt)

        return
      }

      spring.x = k === target ? 1 : 0
      spring.v = 0
    })

    const [wI, wL, wT, wS] = e.w.map((spring) => clamp01(spring.x)) as [
      number,
      number,
      number,
      number,
    ]

    // Levels: raw input, an attack/release envelope, then one more smoothing pass.
    if (L.analyser) readAnalyser(e, L.analyser)
    else if (L.reduce) e.raw.splice(0, 3, ...STATIC_RAW)
    else readLevel(e, L.level)

    const smoothTau = 0.07 + 0.2 * wS

    for (let b = 0; b < 3; b++) {
      const input = e.raw[b] ?? 0

      const r = input < L.threshold ? 0 : clamp01(input * L.sensitivity)

      const envelope = e.env[b] ?? 0

      if (L.reduce) {
        e.env[b] = r
        e.lvl[b] = r
        continue
      }

      const tau = Math.max(1, r > envelope ? L.attack : L.release) / 1000

      const next = envelope + (r - envelope) * (1 - Math.exp(-dtIn / tau))

      e.env[b] = next
      e.lvl[b] = (e.lvl[b] ?? 0) + (next - (e.lvl[b] ?? 0)) * (1 - Math.exp(-dtIn / smoothTau))
    }

    const low = e.lvl[0] ?? 0

    const mid = e.lvl[1] ?? 0

    const high = e.lvl[2] ?? 0

    const energy = clamp01(low * 0.5 + mid * 0.3 + high * 0.2)

    if (!L.reduce) e.shimmerT += dt * (0.35 + 0.65 * wT)

    // The shimmer enters off-span on the left and leaves off-span on the right.
    const shimmerAt = L.reduce ? 0 : -1.4 + 2.8 * ((e.shimmerT / SHIMMER_S) % 1)

    const breath = L.reduce ? 0 : Math.sin(2 * Math.PI * IDLE_BREATH_HZ * t)

    const span = wI * SPAN[0]! + wL * SPAN[1]! + wT * SPAN[2]! + wS * SPAN[3]!

    const bright =
      wI * (BRIGHT[0]! + 0.1 * breath) +
      wL * (BRIGHT[1]! + BRIGHT_GAIN[1]! * energy) +
      wT * BRIGHT[2]! +
      wS * (BRIGHT[3]! + BRIGHT_GAIN[3]! * energy)

    const amp = L.cssH * 0.7

    const speakAmp = 0.28 + 0.72 * energy

    const held = clamp01(L.heldLevel)

    // Curve heights: listening crests travel in, speaking crests travel out.
    for (let i = 0; i <= POINTS; i++) {
      const u = (i / POINTS) * 2 - 1

      const d = Math.sqrt(u * u + 0.004)

      const listen =
        LISTEN_FLOOR * bump(1.1 * d + 0.55 * t) +
        low * 0.75 * bump(1.1 * d + 0.55 * t) +
        mid * 0.4 * bump(2.3 * d + 0.95 * t + 0.18 * u) +
        high * 0.24 * bump(3.8 * d + 1.5 * t - 0.3 * u)

      const speak =
        speakAmp * (0.22 + 0.5 * bump(1.25 * d - 0.62 * t) + 0.12 * bump(2.6 * d - 1.24 * t))

      const sd = (u - shimmerAt) / (SHIMMER_W * 1.6)

      const think = held * (0.12 + 0.4 * Math.exp(-sd * sd))

      e.ys[i] = amp * (e.win[i] ?? 0) * (wL * listen + wS * speak + wT * think)
    }

    // Colour ramp: core in the middle, edge colour at the ends, a lift where the shimmer is.
    ensureColors(e, L.palette)

    const ramp = e.ramp

    const data = e.rampData

    const rctx = ramp?.getContext("2d")

    if (!ramp || !data || !rctx) return false

    const C = e.colors

    const mix = [0, 0, 0, 0, 0, 0]

    for (let k = 0; k < 4; k++) {
      const wk = clamp01(e.w[k]?.x ?? 0)

      for (let c = 0; c < 3; c++) {
        mix[c] = (mix[c] ?? 0) + wk * (C[k * 3 + c] ?? 0)
        mix[3 + c] = (mix[3 + c] ?? 0) + wk * (C[12 + k * 3 + c] ?? 0)
      }
    }

    const px = data.data

    for (let j = 0; j < RAMP; j++) {
      const u = ((j + 0.5) / RAMP) * 2 - 1

      const d = Math.abs(u)

      const m = smoothstep01((d - 0.15) / 0.75)

      const sd = (u - shimmerAt) / SHIMMER_W

      const lift = wT * Math.exp(-sd * sd)

      const q = 1 - d * d

      const alpha = clamp01(bright * L.palette.gain * e.fade * q * Math.sqrt(q) * (1 + 0.55 * lift))

      const o = j * 4

      for (let c = 0; c < 3; c++) {
        const core = mix[c] ?? 0

        px[o + c] = core + ((mix[3 + c] ?? 0) - core) * m
      }

      px[o + 3] = alpha * 255
    }

    rctx.putImageData(data, 0, 0)

    const dpr = pixelRatio()

    const bw = Math.max(1, Math.round(L.cssW * dpr))

    const bh = Math.max(1, Math.round(L.cssH * dpr))

    if (canvas.width !== bw) canvas.width = bw

    if (canvas.height !== bh) canvas.height = bh

    const ctx = canvas.getContext("2d")

    if (!ctx) return false

    ctx.setTransform(bw / L.cssW, 0, 0, bh / L.cssH, 0, 0)
    ctx.globalCompositeOperation = "source-over"
    ctx.globalAlpha = 1
    ctx.clearRect(0, 0, L.cssW, L.cssH)

    const spanPx = Math.max(8, span * L.cssW)

    const x0 = Math.min(L.cssW - spanPx, Math.max(0, L.center * L.cssW - spanPx / 2))

    const dx = spanPx / POINTS

    const base = L.cssH - 1

    const glow = L.palette.glow

    // Mask in white: a faint haze under the curve, two soft glow ribbons and a hairline core.
    ctx.fillStyle = "#fff"

    for (let layer = 1; layer <= 3; layer++) {
      const f = layer / 3

      ctx.globalAlpha = 0.045 * glow
      ctx.beginPath()
      ctx.moveTo(x0, base)

      for (let i = 0; i <= POINTS; i++) ctx.lineTo(x0 + i * dx, base - (e.ys[i] ?? 0) * f)

      ctx.lineTo(x0 + spanPx, base)
      ctx.closePath()
      ctx.fill()
    }

    ctx.globalAlpha = 0.07 * glow
    ribbon(ctx, e, x0, dx, base, 5.5, Number.NaN)
    ctx.globalAlpha = 0.26 * glow
    ribbon(ctx, e, x0, dx, base, 2.2, Number.NaN)
    ctx.globalAlpha = 1
    ribbon(ctx, e, x0, dx, base, 0.85, Number.NaN)

    if (wT > 0.01) {
      ctx.globalAlpha = 0.5 * wT
      ribbon(ctx, e, x0, dx, base, 1.6, shimmerAt)
    }

    // Tint: keep the mask's alpha, take colour and taper from the ramp.
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-in"
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(ramp, x0, 0, spanPx, L.cssH)
    ctx.globalCompositeOperation = "source-over"

    return !L.reduce
  }

  const wake = useVisibleLoop(rootRef, frame, { fpsCap: reduce ? 10 : 0 })

  // Everything the loop reads, written after render so the render stays pure; a sleeping loop
  // (faded out, or a static reduced-motion frame) then wakes to draw the new inputs.
  useEffect(() => {
    latest.current = {
      phase,
      level,
      analyser,
      reduce,
      palette: resolvePalette(resolvedTone),
      intensity,
      center: gatherOffset,
      heldLevel,
      attack,
      release,
      threshold,
      sensitivity,
      cssW: size.width,
      cssH: reachEff,
    }
    wake()
  })

  return (
    <div
      ref={rootRef}
      data-phase={phase}
      className={cn("relative w-full overflow-hidden", className)}
      style={{ borderRadius: radius }}
    >
      {children}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 block w-full"
        style={{ height: reachEff }}
      />
      <LiveRegion message={labels[phase]} />
    </div>
  )
}

/** A syllable-like level source for demos: returns the same [low, mid, high] array each call. */
export function createSimulatedVoice(seed: number): () => [number, number, number] {
  const phrase = valueNoise1D(seed)

  const pitch = valueNoise1D(seed + 53)

  const out: [number, number, number] = [0, 0, 0]

  let t0 = -1

  return () => {
    const now = performance.now()

    if (t0 < 0) t0 = now

    const x = (now - t0) / 1000

    const carrier = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.1 * x + 1.7 * pitch(x * 0.6))

    const speaking = clamp01(phrase(x * 0.7) * 2)

    const env = clamp01(carrier * carrier * speaking)

    out[0] = clamp01(env * (0.9 + 0.1 * pitch(x * 1.9)))
    out[1] = clamp01(env * (0.7 + 0.2 * pitch(x * 2.6)))
    out[2] = clamp01(env * (0.45 + 0.2 * pitch(x * 3.4)))

    return out
  }
}
