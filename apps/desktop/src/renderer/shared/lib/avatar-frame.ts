import { OrbFamily, orbOfLook, type BotLook, type OrbFinish } from "@vex/protocol/bot-avatars"
import { scaleCounts, scaleRadii } from "thinking-orbs"
import { MODE_FRAMES, resolvePreset, type OrbState } from "thinking-orbs/engine"

const VARIANTS = [
  { dots: 1, dotSize: 1 },
  { dots: 0.7, dotSize: 1.25 },
  { dots: 1.35, dotSize: 0.85 },
  { dots: 0.9, dotSize: 1.05 },
] as const

const GEOMETRY = {
  working: [
    { orbitN: 3, particles: 5, ghostN: 8 },
    { orbitN: 5, particles: 2, ghostA: 0.1 },
    { orbitN: 7, particles: 4, ghostN: 0 },
    { orbitN: 9, particles: 3, ghostA: 0.65 },
    { orbitN: 4, particles: 3, ghostN: 2 },
    { orbitN: 6, particles: 5, ghostA: 0.3 },
    { orbitN: 8, particles: 2, ghostN: 6 },
  ],
  searching: [
    { latRings: 4, lonDensity: 14, dimBase: 0.85 },
    { latRings: 9, lonDensity: 8, dimBase: 0.85 },
    { latRings: 5, lonDensity: 8, dimBase: 0.35 },
    { latRings: 8, lonDensity: 14, scanMul: 0, dimBase: 1 },
    { latRings: 6, lonDensity: 10, dimBase: 0.6 },
    { latRings: 7, lonDensity: 12, scanMul: 0.5 },
    { latRings: 10, lonDensity: 10, dimBase: 0.75 },
  ],
  solving: [
    { latRings: 4, lonDensity: 14, moveCount: 6 },
    { latRings: 9, lonDensity: 8, moveCount: 6 },
    { latRings: 5, lonDensity: 8, moveCount: 12 },
    { latRings: 8, lonDensity: 14, moveCount: 18 },
    { latRings: 6, lonDensity: 10, moveCount: 8 },
    { latRings: 7, lonDensity: 12, moveCount: 14 },
    { latRings: 10, lonDensity: 10, moveCount: 10 },
  ],
  listening: [
    { rings: 4, lonDensity: 14 },
    { rings: 9, lonDensity: 8 },
    { rings: 5, lonDensity: 8 },
    { rings: 8, lonDensity: 14 },
    { rings: 6, lonDensity: 10 },
    { rings: 7, lonDensity: 12 },
    { rings: 10, lonDensity: 10 },
  ],
  connecting: [
    { nodeN: 8, thr: 1.1, signals: 2 },
    { nodeN: 12, thr: 0.7, signals: 2 },
    { nodeN: 9, thr: 1.4, signals: 4 },
    { nodeN: 16, thr: 0.85, signals: 6 },
    { nodeN: 10, thr: 0.9, signals: 3 },
    { nodeN: 14, thr: 1.2, signals: 4 },
    { nodeN: 18, thr: 0.75, signals: 5 },
  ],
  weaving: [
    { turns: 1 },
    { turns: 2 },
    { turns: 4 },
    { turns: 5 },
    { turns: 6 },
    { turns: 7 },
    { turns: 8 },
  ],
  breathing: [
    { bandMul: 1.5, wobMul: 0.5 },
    { bandMul: 2.5, wobMul: 1 },
    { bandMul: 5, wobMul: 0.4 },
    { bandMul: 7, wobMul: 1.1 },
    { bandMul: 3.5, wobMul: 0.6 },
    { bandMul: 4.5, wobMul: 0.8 },
    { bandMul: 6, wobMul: 0.7 },
  ],
  shaping: [
    { shape: 0 },
    { shape: 1 },
    { shape: 2 },
    { spread: 1.25 },
    { shape: 0, spread: 0.8 },
    { shape: 1, spread: 1.2 },
    { shape: 2, spread: 0.9 },
  ],
} satisfies Record<OrbFamily, readonly Record<string, number>[]>

const NO_OPTIONS = {}

function geometry(state: OrbState, variant: number, detail: number): Record<string, number> {
  if (variant < 4 && detail === 0) return NO_OPTIONS

  const family = OrbFamily.safeParse(state)

  if (!family.success) return NO_OPTIONS

  let index = variant - 4

  if (variant < 4) index = (variant + detail) % 4
  else if (detail > 0) index = detail + 3

  return GEOMETRY[family.data][index] ?? NO_OPTIONS
}

/** Decode the persisted identity without changing its family or detail. */
export function avatarLook(avatar: BotLook): {
  state: OrbState
  variant: number
  detail: number
  finish: OrbFinish
} {
  const orb = orbOfLook(avatar)

  if (orb.preset === "vector") return { state: "composing", variant: 0, detail: 0, finish: "stock" }

  const [family, variant] = orb.preset.split("-")
  const parsed = OrbFamily.safeParse(family)

  return {
    state: parsed.success ? parsed.data : "working",
    variant: Math.max(0, Math.min(7, Number(variant) - 1 || 0)),
    detail: "detail" in orb ? (orb.detail ?? 0) : 0,
    finish: orb.finish,
  }
}

/** Resolve saved geometry at its canonical size, with fewer samples on small surfaces. */
export function avatarProfile(avatar: BotLook, size: number) {
  const look = avatarLook(avatar)
  const preset = resolvePreset(look.state, 64)
  const settings = VARIANTS[look.variant % VARIANTS.length] ?? VARIANTS[0]
  const density = Math.min(1, Math.max(0.25, size / 64))
  const identity = geometry(look.state, look.variant, look.detail)
  const opts = {
    ...scaleRadii(scaleCounts(preset.opts, settings.dots * density), settings.dotSize * 1.22),
    ...identity,
  }

  // Preserve structural rings, turns and nodes; only thin samples along custom rings.
  if (identity.lonDensity) opts.lonDensity = Math.max(4, Math.round(identity.lonDensity * density))

  return {
    ...look,
    speed: preset.speed,
    frame: (time: number) => MODE_FRAMES[preset.mode](64, time, opts),
  }
}

/** Allocate real display pixels rather than stretching a fixed-size bitmap. */
export function avatarPixels(size: number, dpr: number): number {
  return Math.max(1, Math.round(size * dpr))
}

/** Frequent small faces keep their geometry but skip the GPU material. */
export function avatarUsesMetal(size: number, advanced: boolean, finish: OrbFinish): boolean {
  return size >= 40 && advanced && finish !== "stock"
}
