import { type BotLook, type OrbFinish, type OrbTint } from "@vex/protocol/bot-avatars"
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

import { orbVisualFor, TINT_COLORS } from "./orb-visual"

function MetalOrb({
  state,
  finish,
  tint,
  size,
  metalTheme,
  settings,
  options,
}: {
  state: OrbState
  finish: OrbFinish
  tint: OrbTint | undefined
  size: number
  metalTheme: "dark" | "light"
  settings: { dots: number; dotSize: number }
  options: Record<string, number>
}) {
  const root = useRef<HTMLSpanElement>(null)
  const metalCanvas = useRef<HTMLCanvasElement>(null)
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)")
  const tintColor = tint ? TINT_COLORS[tint] : undefined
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
        // The library sets `destination-in` before calling the mask. Each save/restore below
        // returns to that mode, so the final draw keeps the orb's particle alpha.
        if (tintColor) {
          ctx.save()
          ctx.globalCompositeOperation = "source-atop"
          ctx.globalAlpha = 0.35
          ctx.fillStyle = tintColor
          ctx.fillRect(0, 0, width, height)
          ctx.restore()
        }

        if (finish === "gold") {
          ctx.save()

          if (tintColor) {
            // Gold goes after the tint so the finish stays recognisable, blending rather than
            // replacing it. Saved untinted gold keeps the original colour-burn treatment.
            ctx.globalCompositeOperation = "source-atop"
            ctx.globalAlpha = 0.6
          } else {
            ctx.globalCompositeOperation = "color"
          }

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
  }, [finish, metalTheme, reduced, size, tintColor])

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
        {...(tintColor ? { color: tintColor } : {})}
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
  const { state, finish, tint, settings, options } = orbVisualFor(avatar)
  const tintColor = tint ? TINT_COLORS[tint] : undefined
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
          {...(tintColor ? { color: tintColor } : {})}
        />
      ) : (
        <MetalOrb
          state={state}
          finish={finish}
          tint={tint}
          size={size}
          metalTheme={metalTheme}
          settings={settings}
          options={options}
        />
      )}
    </span>
  )
}
