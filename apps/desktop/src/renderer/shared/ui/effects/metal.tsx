import {
  getSharedPreset,
  isMetalFxSupported,
  MetalFx,
  pauseShared,
  resumeShared,
  setSharedPreset,
  setSharedPresetMode,
} from "metal-fx"
import { type CSSProperties, type ReactNode, useEffect, useSyncExternalStore } from "react"
import { ThinkingOrb, type OrbState } from "thinking-orbs"

import { useTheme } from "@/shared/hooks/use-theme"
import { shownVariant } from "@/shared/lib/theme"

/**
 * Liquid metal and agent orbs, ported from vex-old-old.
 *
 * One accent, and it is silver: metal marks the one action that matters in a view. Never on a
 * second button in the same view, never on text.
 */

/**
 * The stock silver preset splits the red and blue channels hard (shift 0.6–0.75), which on thin UI
 * rings reads as uneven rainbow fringing along the border. Softening the split to near the preset
 * baseline keeps a whisper of chroma in the metal while the smear goes. metal-fx keeps one shared
 * preset, so this is applied globally per theme; the last ring to render wins, which in practice is
 * the scheme the app is showing.
 */
const COLD_SILVER_SHIFT = 0.25

/**
 * The stock stripes have hard edges (0.05), so a dark stripe on a thin ring reads as a break in the
 * outline. Softer stripes keep the ring continuous.
 */
const SILVER_SOFTNESS = 0.4

/**
 * The darkest stripe on a dark surface is black, which reads as a gap in the ring. A graphite floor
 * keeps the whole ring visibly metal.
 */
const SILVER_FLOOR = "#55565cff"

/** Slow the flow so the metal drifts rather than churns. */
const SILVER_SPEED = 0.55

/**
 * metal-fx paints its shared frame at 15fps to save power, which reads as stutter on a ring that
 * is meant to look like metal. The patch in `patches/metal-fx@2.0.11.patch` reads this value, so
 * the app asks for every display frame up to 60.
 */
const FRAME_MS = 1000 / 60 - 2

declare global {
  // eslint-disable-next-line no-var
  var vexMetalFrameMs: number | undefined
}

globalThis.vexMetalFrameMs = FRAME_MS

let tunedTheme: "dark" | "light" | null = null

function tuneSilver(theme: "dark" | "light"): void {
  if (tunedTheme === theme) return

  setSharedPreset("silver", theme)

  const mode = getSharedPreset()

  if (!mode) return

  // `setSharedPreset` stops switching the preset body once `setSharedPresetMode` has written one,
  // so the mode read back here can still carry the previous theme's tuning. Set every value this
  // module owns explicitly rather than inheriting: `colorBack` in particular is the graphite floor
  // that only belongs on a dark surface, and leaving it on light puts a dark ring around a pale
  // face.
  setSharedPresetMode({
    ...mode,
    shiftRed: COLD_SILVER_SHIFT,
    shiftBlue: COLD_SILVER_SHIFT,
    softness: SILVER_SOFTNESS,
    speed: SILVER_SPEED,
    colorBack: theme === "dark" ? SILVER_FLOOR : mode.colorBack,
  })

  tunedTheme = theme
}

/**
 * metal-fx already stops for hidden tabs and off-screen rings. Also hold the shared clock while the
 * window is in the background (another app focused), so a Vex window left open all day costs
 * nothing; it resumes from the same frame. `hasFocus()` stays true while focus is inside one of our
 * iframes.
 */
let focusSyncInstalled = false

function syncMetalToFocus(): void {
  if (document.hasFocus()) resumeShared()
  else pauseShared()
}

function installFocusSync(): void {
  if (focusSyncInstalled) return

  focusSyncInstalled = true
  window.addEventListener("focus", syncMetalToFocus)
  // Focus moving into an iframe fires blur before hasFocus() settles.
  window.addEventListener("blur", () => setTimeout(syncMetalToFocus, 0))
}

/** Long enough for the shared renderer to paint a ring's first frame. */
const FIRST_FRAME_MS = 400

/** The theme the page is showing, as metal-fx wants it, kept live under "system". */
function useMetalTheme(): "dark" | "light" {
  const { theme } = useTheme()

  // `shownVariant` reads `matchMedia` at call time, and the theme store does not notify on an OS
  // flip under "system", so subscribe here or a ring keeps the variant it mounted with.
  const osDark = useSyncExternalStore(subscribeColorScheme, prefersDark, () => false)

  return theme === "system" ? (osDark ? "dark" : "light") : shownVariant(theme)
}

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)"

function prefersDark(): boolean {
  return window.matchMedia(COLOR_SCHEME_QUERY).matches
}

function subscribeColorScheme(listener: () => void): () => void {
  const list = window.matchMedia(COLOR_SCHEME_QUERY)

  list.addEventListener("change", listener)

  return () => list.removeEventListener("change", listener)
}

/** Whether the user asked for less motion. Live, so flipping the OS setting takes effect. */
function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedMotion, () => false)
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"

function reducedMotion(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

function subscribeReducedMotion(listener: () => void): () => void {
  const list = window.matchMedia(REDUCED_MOTION_QUERY)

  list.addEventListener("change", listener)

  return () => list.removeEventListener("change", listener)
}

/**
 * An animated metal ring around one element. Reserve it for one or two hero elements per screen,
 * and pause it when the element is idle so the renderer does no work.
 *
 * metal-fx throws without WebGL2 (GPU-less machines, headless browsers), so this degrades to the
 * host's own chrome instead of crashing the surface.
 */
export function SilverMetal({
  children,
  active = true,
  variant = "button",
  strength = 0.7,
  ringCssPx,
  className,
  style,
}: {
  children: ReactNode
  active?: boolean
  variant?: "button" | "circle"
  strength?: number
  /** Ring band width, CSS px. The variant default is 1 for buttons — thin on long edges; ~2px
   *  reads as a real metal band on all four sides. */
  ringCssPx?: number
  className?: string
  style?: CSSProperties
}) {
  const theme = useMetalTheme()
  const reduced = useReducedMotion()
  const supported = isMetalFxSupported()

  // Runs after MetalFx's own effects, so the shared renderer exists (it is rebuilt when the last
  // ring unmounts, which drops a previous pause).
  useEffect(() => {
    if (!supported) return

    installFocusSync()
    // metal-fx keeps a ring's host hidden until the clock paints a first frame, so a ring mounted
    // while the window is unfocused (a background window, headless Chrome) would hide its composer
    // until the user focuses it. Let it paint, then hold the clock.
    resumeShared()

    if (document.hasFocus()) return undefined

    const timer = window.setTimeout(syncMetalToFocus, FIRST_FRAME_MS)

    return () => window.clearTimeout(timer)
  }, [supported])

  if (!supported) {
    return (
      <div className={className} style={style}>
        {children}
      </div>
    )
  }

  tuneSilver(theme)

  return (
    <MetalFx
      preset="silver"
      variant={variant}
      theme={theme}
      strength={strength}
      paused={!active || reduced}
      // The halo overlay's catch-light wanders and blinks around the ring — reads as a stray light,
      // not metal. Shader ring only.
      disableGlow
      // Keep the host's own border and shadow: normalization strips the composer's light-mode edge
      // and leaves a flat white slab.
      normalizeHostStyles={false}
      {...(ringCssPx === undefined ? {} : { ringCssPx })}
      {...(className === undefined ? {} : { className })}
      {...(style === undefined ? {} : { style })}
    >
      {children}
    </MetalFx>
  )
}

/**
 * Agent activity orb (thinking-orbs). Dotted, so it matches the pixel `[·]` mark. 20px inline,
 * 64px for hero moments.
 */
export function AgentOrb({
  state = "working",
  size = 20,
  paused = false,
  label,
  className,
}: {
  state?: OrbState
  size?: 20 | 32 | 64
  paused?: boolean
  /** Overrides the library's own per-state label; leave unset to get the right one. */
  label?: string
  className?: string
}) {
  const theme = useMetalTheme()

  return (
    <ThinkingOrb
      state={state}
      size={size}
      theme={theme}
      paused={paused}
      {...(label === undefined ? {} : { "aria-label": label })}
      {...(className === undefined ? {} : { className })}
    />
  )
}
