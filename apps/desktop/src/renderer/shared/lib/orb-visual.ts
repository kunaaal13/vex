import {
  OrbFamily,
  orbOfLook,
  type BotLook,
  type OrbFinish,
  type OrbTint,
} from "@vex/core/protocol/bot-avatars"
import type { OrbState } from "thinking-orbs"

/**
 * The original four variant settings. Every orb uses this exact appearance: tint only changes
 * colour, so all supported peers draw the same geometry for a given preset and detail.
 */
export const LEGACY_VARIANTS = [
  { dots: 1, dotSize: 1 },
  { dots: 0.7, dotSize: 1.25 },
  { dots: 1.35, dotSize: 0.85 },
  { dots: 0.9, dotSize: 1.05 },
] as const satisfies readonly { dots: number; dotSize: number }[]

/** The original seven-entry geometry tables, shared by every orb regardless of tint. */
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

const NO_OPTIONS: Record<string, number> = {}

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

  return {
    state,
    variant,
    detail,
    finish: orb.finish,
    tint,
    settings: LEGACY_VARIANTS[variant % LEGACY_VARIANTS.length] ?? LEGACY_VARIANTS[0],
    options: legacyGeometry(state, variant, detail),
  }
}
