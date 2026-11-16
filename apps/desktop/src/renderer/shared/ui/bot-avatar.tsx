import { OrbFamily, orbOfLook, type BotLook, type OrbFinish } from "@vex/protocol/bot-avatars"
import {
  createInstance,
  destroyInstance,
  isMetalFxSupported,
  PRESETS,
  setSharedPresetMode,
  updateInstance,
} from "metal-fx"
import { useEffect, useMemo, useRef } from "react"
import { ThinkingOrb, type OrbState } from "thinking-orbs"

import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useMediaQuery } from "@/shared/hooks/use-media-query"
import { useTheme } from "@/shared/hooks/use-theme"
import { shownVariant } from "@/shared/lib/theme"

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

function orbLook(avatar: BotLook): {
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

function MetalOrb({
  state,
  variant,
  detail,
  finish,
  size,
  metalTheme,
}: {
  state: OrbState
  variant: number
  detail: number
  finish: OrbFinish
  size: number
  metalTheme: "dark" | "light"
}) {
  const root = useRef<HTMLSpanElement>(null)
  const metalCanvas = useRef<HTMLCanvasElement>(null)
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)")
  const settings = VARIANTS[variant % VARIANTS.length] ?? VARIANTS[0]
  const options = geometry(state, variant, detail)
  const dimensions = useMemo(() => ({ width: size, height: size }), [size])

  useEffect(() => {
    const host = root.current
    const canvas = metalCanvas.current
    const orb = host?.querySelector<HTMLCanvasElement>("canvas[data-orb]")

    if (!host || !canvas || !orb || !isMetalFxSupported()) return undefined

    // Use the same shared material as the composer. Gold is a tint on the copied frame,
    // so it cannot change the composer's silver preset.
    setSharedPresetMode({ ...PRESETS.silver.modes[metalTheme], shiftRed: 0.25, shiftBlue: 0.25 })

    const instance = createInstance({
      hostCanvas: canvas,
      cssWidth: size,
      cssHeight: size,
      cornerRadius: 0,
      kind: "circle",
      shaderScale: (1.3 * size) / 64,
      paused: reduced,
      mask: (ctx, width, height) => {
        if (finish === "gold") {
          ctx.save()
          ctx.globalCompositeOperation = "color"
          ctx.fillStyle = "#dca84f"
          ctx.fillRect(0, 0, width, height)
          ctx.restore()
        }

        ctx.drawImage(orb, 0, 0, width, height)
      },
    })
    const observer = new IntersectionObserver(([entry]) => {
      updateInstance(instance, { paused: reduced || !entry?.isIntersecting })
    })

    observer.observe(host)

    return () => {
      observer.disconnect()
      destroyInstance(instance)
    }
  }, [finish, metalTheme, reduced, size])

  return (
    <span ref={root} className="relative block" style={dimensions}>
      <ThinkingOrb
        data-orb
        state={state}
        theme={metalTheme}
        size={64}
        dots={settings.dots}
        dotSize={settings.dotSize * 1.22}
        opts={options}
        style={dimensions}
      />
      <canvas ref={metalCanvas} className="pointer-events-none absolute inset-0 size-full" />
    </span>
  )
}

/** A bot's decorative, persistent orb identity. */
export function BotAvatar({
  avatar,
  size = 40,
  className,
}: {
  avatar: BotLook
  size?: number
  className?: string
}) {
  const [advanced] = useAdvancedMode()
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)")
  const { theme } = useTheme()
  const { state, variant, detail, finish } = orbLook(avatar)
  const settings = VARIANTS[variant % VARIANTS.length] ?? VARIANTS[0]
  const options = geometry(state, variant, detail)
  const metalTheme = theme === "system" ? (systemDark ? "dark" : "light") : shownVariant(theme)
  const dimensions = useMemo(() => ({ width: size, height: size }), [size])
  const avatarStyle = useMemo(() => {
    const brightness = metalTheme === "dark" ? 2 : 0.6

    return { display: "block", flexShrink: 0, filter: `brightness(${brightness})` }
  }, [metalTheme])

  return (
    <span className={className} aria-hidden="true" style={avatarStyle}>
      {!advanced || finish === "stock" ? (
        <ThinkingOrb
          state={state}
          theme={metalTheme}
          size={64}
          dots={settings.dots}
          dotSize={settings.dotSize * 1.22}
          opts={options}
          style={dimensions}
        />
      ) : (
        <MetalOrb
          state={state}
          variant={variant}
          detail={detail}
          finish={finish}
          size={size}
          metalTheme={metalTheme}
        />
      )}
    </span>
  )
}
