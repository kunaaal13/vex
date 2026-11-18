import { orbOfLook, type BotLook } from "@vex/core/bots/avatars"
import { isUndefined } from "@vex/core/shared/guards"
import {
  createInstance,
  destroyInstance,
  isMetalFxSupported,
  PRESETS,
  setSharedPresetMode,
  updateInstance,
} from "metal-fx"
import { useLayoutEffect, useMemo, type RefObject } from "react"
import { paintFrame } from "thinking-orbs/engine"

import { createAvatarClock } from "@/shared/lib/avatar-clock"
import { avatarPixels, avatarProfile, avatarUsesMetal } from "@/shared/lib/avatar-frame"
import {
  joinAvatarFrame,
  leaveAvatarFrame,
  paintAvatarFrame,
} from "@/shared/lib/avatar-frame-share"
import { avatarMotionActive } from "@/shared/lib/avatar-motion"
import { createAvatarScheduler } from "@/shared/lib/avatar-scheduler"
import { TINT_COLORS } from "@/shared/lib/orb-visual"

const GOLD = { r: 220, g: 168, b: 79 }
const clock = createAvatarClock()
const frameTime = () => document.timeline?.currentTime ?? performance.now()

const scheduler = createAvatarScheduler(
  (frame) => requestAnimationFrame(frame),
  (handle) => cancelAnimationFrame(handle),
)

/** Keep identity canvases mounted and give only the visible material an animation clock. */
export function useAvatarRenderer(
  stockRef: RefObject<HTMLCanvasElement | null>,
  metalRef: RefObject<HTMLCanvasElement | null>,
  avatar: BotLook,
  size: number,
  theme: "dark" | "light",
  advanced: boolean,
  reduced: boolean,
) {
  const orb = orbOfLook(avatar)
  const { preset, finish } = orb
  const detail = "detail" in orb ? orb.detail : undefined
  const tint = "tint" in orb ? orb.tint : undefined
  const sculpture = "sculpture" in orb ? orb.sculpture : undefined
  const tintColor = tint && preset !== "vector" && !sculpture ? TINT_COLORS[tint] : undefined
  const profile = useMemo(
    () => avatarProfile({ kind: "orb", preset, finish, detail, sculpture }),
    [preset, finish, detail, sculpture],
  )

  useLayoutEffect(() => {
    const stock = stockRef.current
    const metal = metalRef.current
    const ctx = stock?.getContext("2d")

    if (!stock || !metal || !ctx) return undefined

    let visible = false
    let focused = document.hasFocus()
    let stopClock: ((now: number) => void) | undefined
    let unsubscribe: (() => void) | undefined
    let instance: ReturnType<typeof createInstance> | undefined
    let active = false
    let disposed = false
    let focusTimer: ReturnType<typeof setTimeout> | undefined

    metal.style.opacity = "0"
    stock.style.opacity = "1"

    const gold = advanced && profile.finish === "gold"
    let color = gold ? GOLD : undefined

    if (tintColor) {
      const hex = Number.parseInt(tintColor.slice(1), 16)
      const tint = { r: (hex >> 16) & 255, g: (hex >> 8) & 255, b: hex & 255 }

      // Small avatars and GPU fallbacks use the same tint mix as the metal mask.
      color = gold
        ? {
            r: Math.round(tint.r * 0.6 + GOLD.r * 0.4),
            g: Math.round(tint.g * 0.6 + GOLD.g * 0.4),
            b: Math.round(tint.b * 0.6 + GOLD.b * 0.4),
          }
        : tint
    }

    // BotAvatar applies brightness 2 (dark) / 0.6 (light); keep the approved silver ink after it.
    if (profile.sculpture) {
      color = theme === "dark" ? { r: 92, g: 92, b: 94 } : { r: 142, g: 147, b: 157 }
    }

    const maskOpacity = gold ? 0.72 : 0.35
    const maskColor = color ? `rgb(${color.r} ${color.g} ${color.b})` : null

    const pixels = avatarPixels(size, window.devicePixelRatio || 1)

    // Every avatar of one bot draws the same frame, so it is painted once per tick and copied:
    // a chat's rows then cost one orb paint a frame between them, not one each.
    const share = joinAvatarFrame(
      [
        profile.state,
        profile.variant,
        profile.detail,
        profile.finish,
        profile.sculpture,
        size,
        theme,
        isUndefined(color) ? "" : `${color.r},${color.g},${color.b}`,
        reduced,
      ].join("|"),
      stock,
      pixels,
      (frameCtx, now) => {
        frameCtx.setTransform(pixels / 64, 0, 0, pixels / 64, 0, 0)
        frameCtx.clearRect(0, 0, 64, 64)
        const stillTime = profile.sculpture ? 0 : 0.6

        paintFrame(
          frameCtx,
          profile.frame(reduced ? stillTime : stillTime + clock.read(now) * profile.speed),
          theme === "dark",
          color,
        )
      },
      () => document.createElement("canvas"),
    )

    // The scheduler's tick time is the share's unit: avatars asking on one tick paint once.
    const paint = (now: number = Number(frameTime())) => paintAvatarFrame(share, now)

    // The canvas is not sized until a frame is painted; this is that frame.
    paint()

    if (avatarUsesMetal(size, advanced, profile.finish) && isMetalFxSupported()) {
      try {
        setSharedPresetMode({ ...PRESETS.silver.modes[theme], shiftRed: 0.25, shiftBlue: 0.25 })
        instance = createInstance({
          hostCanvas: metal,
          cssWidth: size,
          cssHeight: size,
          cornerRadius: 0,
          kind: "circle",
          shaderScale: (1.3 * size) / 64,
          paused: true,
          mask: (mask, width, height) => {
            // The material's own frame drives geometry; there is no underlying live RAF.
            paint()

            if (maskColor) {
              mask.save()
              mask.globalCompositeOperation = tintColor ? "source-atop" : "color"
              mask.globalAlpha = tintColor ? maskOpacity : 1
              mask.fillStyle = maskColor
              mask.fillRect(0, 0, width, height)
              mask.restore()
            }

            mask.drawImage(stock, 0, 0, width, height)
          },
          onFirstCopy: () => {
            // Keep the usable stock frame until a complete masked material exists.
            if (!disposed) metal.style.opacity = "1"
          },
        })
      } catch {
        // GPU allocation can fail after the capability probe; keep the painted CPU fallback.
        instance = undefined
      }
    }

    function sync() {
      active = avatarMotionActive(visible, focused, document.visibilityState === "visible", reduced)

      if (active && !stopClock) stopClock = clock.start(Number(frameTime()))
      else if (!active && stopClock) {
        stopClock(Number(frameTime()))
        stopClock = undefined
      }

      unsubscribe?.()
      unsubscribe = undefined

      if (instance) updateInstance(instance, { paused: !active })
      else if (active) unsubscribe = scheduler.subscribe((now) => paint(now))
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false
      sync()
    })
    const focus = () => {
      focused = true
      sync()
    }
    const blur = () => {
      clearTimeout(focusTimer)
      focusTimer = setTimeout(() => {
        if (disposed) return

        focused = document.hasFocus()
        sync()
      }, 0)
    }
    const resize = () => paint()

    observer.observe(stock)
    document.addEventListener("visibilitychange", sync)
    window.addEventListener("focus", focus)
    window.addEventListener("blur", blur)
    window.addEventListener("resize", resize)

    return () => {
      disposed = true
      leaveAvatarFrame(share, stock)
      stopClock?.(Number(frameTime()))
      clearTimeout(focusTimer)
      unsubscribe?.()
      observer.disconnect()
      document.removeEventListener("visibilitychange", sync)
      window.removeEventListener("focus", focus)
      window.removeEventListener("blur", blur)
      window.removeEventListener("resize", resize)

      if (instance) destroyInstance(instance)
    }
  }, [stockRef, metalRef, profile, size, theme, advanced, reduced, tintColor])
}
