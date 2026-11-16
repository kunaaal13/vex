import { orbOfLook, type BotLook } from "@vex/protocol/bot-avatars"
import {
  createInstance,
  destroyInstance,
  isMetalFxSupported,
  PRESETS,
  setSharedPresetMode,
  updateInstance,
} from "metal-fx"
import { useLayoutEffect, useMemo, useRef, type RefObject } from "react"
import { paintFrame } from "thinking-orbs/engine"

import { avatarPixels, avatarProfile, avatarUsesMetal } from "@/shared/lib/avatar-frame"
import { avatarMotionActive } from "@/shared/lib/avatar-motion"
import { createAvatarScheduler } from "@/shared/lib/avatar-scheduler"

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
  const clock = useRef(0.6)
  const orb = orbOfLook(avatar)
  const { preset, finish } = orb
  const detail = "detail" in orb ? orb.detail : undefined
  const profile = useMemo(
    () => avatarProfile({ kind: "orb", preset, finish, detail }, size),
    [preset, finish, detail, size],
  )

  useLayoutEffect(() => {
    const stock = stockRef.current
    const metal = metalRef.current
    const ctx = stock?.getContext("2d")

    if (!stock || !metal || !ctx) return undefined

    let visible = false
    let focused = document.hasFocus()
    let last: number | null = null
    let unsubscribe: (() => void) | undefined
    let instance: ReturnType<typeof createInstance> | undefined
    let active = false
    let disposed = false
    let focusTimer: ReturnType<typeof setTimeout> | undefined

    metal.style.opacity = "0"
    stock.style.opacity = "1"

    const paint = (now: number) => {
      if (active && last !== null)
        clock.current += Math.min(0.1, (now - last) / 1000) * profile.speed

      last = active ? now : null
      const pixels = avatarPixels(size, window.devicePixelRatio || 1)

      if (stock.width !== pixels || stock.height !== pixels) {
        stock.width = pixels
        stock.height = pixels
      }

      ctx.setTransform(pixels / 64, 0, 0, pixels / 64, 0, 0)
      ctx.clearRect(0, 0, 64, 64)
      paintFrame(
        ctx,
        profile.frame(reduced ? 0.6 : clock.current),
        theme === "dark",
        advanced && profile.finish === "gold" ? { r: 220, g: 168, b: 79 } : undefined,
      )
    }

    paint(performance.now())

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
            paint(performance.now())

            if (profile.finish === "gold") {
              mask.save()
              mask.globalCompositeOperation = "color"
              mask.fillStyle = "#dca84f"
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
      last = null
      unsubscribe?.()
      unsubscribe = undefined

      if (instance) updateInstance(instance, { paused: !active })
      else if (active) unsubscribe = scheduler.subscribe(paint)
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
    const resize = () => paint(performance.now())

    observer.observe(stock)
    document.addEventListener("visibilitychange", sync)
    window.addEventListener("focus", focus)
    window.addEventListener("blur", blur)
    window.addEventListener("resize", resize)

    return () => {
      disposed = true
      clearTimeout(focusTimer)
      unsubscribe?.()
      observer.disconnect()
      document.removeEventListener("visibilitychange", sync)
      window.removeEventListener("focus", focus)
      window.removeEventListener("blur", blur)
      window.removeEventListener("resize", resize)

      if (instance) destroyInstance(instance)
    }
  }, [stockRef, metalRef, profile, size, theme, advanced, reduced])
}
