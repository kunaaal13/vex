import {
  OrbFamily,
  orbOfLook,
  type BotLook,
  type OrbFinish,
  type OrbTint,
} from "@vex/protocol/bot-avatars"
import type { OrbState } from "thinking-orbs"

/** Particle density and dot size for each of the eight variants. */
export const VARIANTS = [
  { dots: 1, dotSize: 1 }, // balanced
  { dots: 0.7, dotSize: 1.6 }, // bold, large
  { dots: 1.7, dotSize: 0.6 }, // dense, fine
  { dots: 0.8, dotSize: 0.75 }, // delicate, small
  { dots: 0.5, dotSize: 0.85 }, // geometry1, sparse structure
  { dots: 1, dotSize: 0.9 }, // geometry2, layered
  { dots: 1.35, dotSize: 0.8 }, // geometry3, dense
  { dots: 1.6, dotSize: 0.55 }, // geometry4, densest detail
] as const satisfies readonly { dots: number; dotSize: number }[]

/**
 * The four original variant settings. Saved orbs with no tint field keep this exact appearance,
 * even when they carry a detail from 1 to 3; only the expanded identity space uses {@link VARIANTS}.
 */
export const LEGACY_VARIANTS = [
  { dots: 1, dotSize: 1 },
  { dots: 0.7, dotSize: 1.25 },
  { dots: 1.35, dotSize: 0.85 },
  { dots: 0.9, dotSize: 1.05 },
] as const satisfies readonly { dots: number; dotSize: number }[]

/** The original seven-entry geometry tables, kept for orbs saved before detail and tint existed. */
export const LEGACY_GEOMETRY: Record<OrbFamily, readonly Record<string, number>[]> = {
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

/** Twelve clearly distinct geometry knobs per family, indexed by (variant + detail) % 12. */
export const GEOMETRY: Record<OrbFamily, readonly Record<string, number>[]> = {
  working: [
    { orbitN: 5, particles: 5, ghostA: 0.2 }, // balanced
    { orbitN: 2, particles: 2, ghostA: 0.1 }, // bold: fewer, larger dots
    { orbitN: 10, particles: 12, ghostN: 4 }, // dense
    { orbitN: 4, particles: 3, ghostA: 0.7 }, // delicate
    { orbitN: 2, particles: 3, ghostN: 0 }, // geometry1: sparse
    { orbitN: 4, particles: 5, ghostA: 0.15 }, // geometry2
    { orbitN: 6, particles: 8, ghostN: 4 }, // geometry3
    { orbitN: 8, particles: 10, ghostA: 0.4 }, // geometry4: dense
    { orbitN: 9, particles: 7, ghostN: 6 },
    { orbitN: 12, particles: 4, ghostA: 0.9 },
    { orbitN: 1, particles: 12, ghostN: 12 },
    { orbitN: 11, particles: 2, ghostN: 3, ghostA: 0.3 },
  ],
  searching: [
    { latRings: 3, lonDensity: 8, dimBase: 0.9 },
    { latRings: 5, lonDensity: 12, dimBase: 0.7 },
    { latRings: 7, lonDensity: 6, scanMul: 0.2 },
    { latRings: 9, lonDensity: 16, dimBase: 0.5 },
    { latRings: 4, lonDensity: 10, scanMul: 0, dimBase: 1 },
    { latRings: 6, lonDensity: 14, dimBase: 0.35 },
    { latRings: 8, lonDensity: 9, scanMul: 0.6, dimBase: 0.8 },
    { latRings: 10, lonDensity: 20, dimBase: 0.6 },
    { latRings: 2, lonDensity: 24, scanMul: 1.2 },
    { latRings: 11, lonDensity: 7, dimBase: 0.25 },
    { latRings: 12, lonDensity: 18, scanMul: 0.4, dimBase: 0.45 },
    { latRings: 5, lonDensity: 22, dimBase: 0.75, scanMul: 0.9 },
  ],
  solving: [
    { latRings: 3, lonDensity: 8, moveCount: 4 },
    { latRings: 5, lonDensity: 12, moveCount: 8 },
    { latRings: 7, lonDensity: 6, moveCount: 14 },
    { latRings: 9, lonDensity: 16, moveCount: 6 },
    { latRings: 4, lonDensity: 10, moveCount: 18 },
    { latRings: 6, lonDensity: 14, moveCount: 10 },
    { latRings: 8, lonDensity: 9, moveCount: 22 },
    { latRings: 10, lonDensity: 20, moveCount: 12 },
    { latRings: 2, lonDensity: 24, moveCount: 26 },
    { latRings: 11, lonDensity: 7, moveCount: 16 },
    { latRings: 12, lonDensity: 18, moveCount: 28 },
    { latRings: 5, lonDensity: 22, moveCount: 20 },
  ],
  listening: [
    { rings: 2, lonDensity: 6 },
    { rings: 4, lonDensity: 10 },
    { rings: 6, lonDensity: 14 },
    { rings: 8, lonDensity: 8 },
    { rings: 3, lonDensity: 18 },
    { rings: 5, lonDensity: 12 },
    { rings: 7, lonDensity: 20 },
    { rings: 9, lonDensity: 16 },
    { rings: 10, lonDensity: 24 },
    { rings: 11, lonDensity: 9 },
    { rings: 12, lonDensity: 22 },
    { rings: 2, lonDensity: 26 },
  ],
  connecting: [
    { nodeN: 6, thr: 1.2, signals: 2 },
    { nodeN: 9, thr: 0.8, signals: 3, lineW: 1 },
    { nodeN: 12, thr: 1.4, signals: 4, spread: 1.2 },
    { nodeN: 15, thr: 0.6, signals: 5, lineW: 1.5 },
    { nodeN: 5, thr: 1.6, signals: 2, spread: 0.7 },
    { nodeN: 8, thr: 1, signals: 6 },
    { nodeN: 11, thr: 0.7, signals: 3, lineW: 2, spread: 1.2 },
    { nodeN: 14, thr: 1.1, signals: 4, spread: 0.9 },
    { nodeN: 18, thr: 0.5, signals: 8, lineW: 0.8 },
    { nodeN: 7, thr: 1.8, signals: 3, lineW: 1.2, spread: 1.1 },
    { nodeN: 20, thr: 0.9, signals: 6, spread: 1.2 },
    { nodeN: 10, thr: 1.3, signals: 5, lineW: 2.5 },
  ],
  weaving: [
    { turns: 1 },
    { turns: 2 },
    { turns: 3 },
    { turns: 4 },
    { turns: 5 },
    { turns: 6 },
    { turns: 7 },
    { turns: 8 },
    { turns: 10 },
    { turns: 12 },
    { turns: 16 },
    { turns: 20 },
  ],
  breathing: [
    { bandMul: 1.5, wobMul: 0.4 },
    { bandMul: 2.5, wobMul: 0.8 },
    { bandMul: 4, wobMul: 0.3 },
    { bandMul: 6, wobMul: 1 },
    { bandMul: 3, wobMul: 0.6, spin: 0.5 },
    { bandMul: 5, wobMul: 0.2, spin: 1 },
    { bandMul: 7, wobMul: 0.9, spin: -0.5 },
    { bandMul: 2, wobMul: 1.2, spin: 0.25 },
    { bandMul: 7, wobMul: 0.5, spin: 2 },
    { bandMul: 3.5, wobMul: 0.7, spin: -1 },
    { bandMul: 6, wobMul: 0.15, spin: -1.5 },
    { bandMul: 4.5, wobMul: 1.4, spin: 1.5 },
  ],
  shaping: [
    { shape: 0 },
    { shape: 1 },
    { shape: 2 },
    { shape: 0, spread: 1.25 },
    { shape: 1, spread: 0.8 },
    { shape: 2, spread: 1.2 },
    { shape: 0, spread: 0.6 },
    { shape: 1, spread: 1.5 },
    { shape: 2, spread: 0.75 },
    { shape: 0, spread: 1.8 },
    { shape: 1, spread: 0.5 },
    { shape: 2, spread: 1.6 },
  ],
}

const NO_OPTIONS: Record<string, number> = {}

/** Geometry options for a state/variant/detail, or none for the composing orb. */
export function geometry(state: OrbState, variant: number, detail: number): Record<string, number> {
  if (state === "composing") return NO_OPTIONS

  const family = OrbFamily.safeParse(state)

  if (!family.success) return NO_OPTIONS

  const index = (variant + detail) % 12

  return GEOMETRY[family.data][index] ?? NO_OPTIONS
}

/** The original rule for a saved orb's geometry, including how detail shifted the table index. */
export function legacyGeometry(
  state: OrbState,
  variant: number,
  detail: number,
): Record<string, number> {
  const family = OrbFamily.safeParse(state)

  if (!family.success) return NO_OPTIONS

  if (variant < 4) {
    if (detail === 0) return NO_OPTIONS

    return LEGACY_GEOMETRY[family.data][(variant + detail) % 4] ?? NO_OPTIONS
  }

  if (detail > 0) return LEGACY_GEOMETRY[family.data][detail + 3] ?? NO_OPTIONS

  return LEGACY_GEOMETRY[family.data][variant - 4] ?? NO_OPTIONS
}

/**
 * These families let geometry override every count knob, so the variant's `dots` multiplier has no
 * effect; only `dotSize` varies. Keep the multiplier where the engine still reads it.
 */
const COUNT_OVERRIDING_STATES: ReadonlySet<OrbState> = new Set([
  "working",
  "searching",
  "solving",
  "listening",
  "connecting",
])

function settingsFor(state: OrbState, variant: number): { dots: number; dotSize: number } {
  const base = VARIANTS[variant % VARIANTS.length] ?? VARIANTS[0]

  return COUNT_OVERRIDING_STATES.has(state) ? { dots: 1, dotSize: base.dotSize } : base
}

/** One tasteful hex colour per OrbTint, chosen by hand rather than by index. */
export const TINT_COLORS: Record<OrbTint, string> = {
  slate: "#9aa4b2",
  azure: "#4a90e2",
  teal: "#2fb6a8",
  jade: "#4cae6b",
  amber: "#e0a23c",
  rose: "#d9607a",
  violet: "#9a72d6",
  lime: "#9dc446",
}

/** Resolve a stored avatar into the pure inputs the orb renderers need. */
export function orbVisualFor(avatar: BotLook): {
  state: OrbState
  variant: number
  detail: number
  finish: OrbFinish
  tint: OrbTint | undefined
  settings: { dots: number; dotSize: number }
  options: Record<string, number>
} {
  const orb = orbOfLook(avatar)

  if (orb.preset === "vector") {
    return {
      state: "composing",
      variant: 0,
      detail: 0,
      finish: "stock",
      tint: undefined,
      settings: { dots: 1, dotSize: 1 },
      options: {},
    }
  }

  const [family, rawVariant] = orb.preset.split("-")
  const parsed = OrbFamily.safeParse(family)
  const variant = Math.max(0, Math.min(7, Number(rawVariant) - 1 || 0))
  const detail = "detail" in orb ? (orb.detail ?? 0) : 0
  const state: OrbState = parsed.success ? parsed.data : "working"
  const tint = "tint" in orb ? orb.tint : undefined
  // A missing tint means this identity predates tints, even when it has a detail from 1 to 3.
  // Draw it exactly as before; stored tints opt into the new eight-variant, twelve-geometry path.
  const legacy = tint === undefined

  return {
    state,
    variant,
    detail,
    finish: orb.finish,
    tint,
    settings: legacy
      ? (LEGACY_VARIANTS[variant % LEGACY_VARIANTS.length] ?? LEGACY_VARIANTS[0])
      : settingsFor(state, variant),
    options: legacy ? legacyGeometry(state, variant, detail) : geometry(state, variant, detail),
  }
}
