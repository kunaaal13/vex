import { orbOfLook, type BotLook } from "@vex/core/bots/avatars"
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
  paintSharedAvatar,
  resizeAvatarCanvas,
} from "@/shared/lib/avatar-frame-share"
import { AVATAR_AWAKE_MS, avatarMotionActive } from "@/shared/lib/avatar-motion"
import { type AvatarCadence, createAvatarScheduler } from "@/shared/lib/avatar-scheduler"
import { TINT_COLORS } from "@/shared/lib/orb-visual"

const GOLD = { r: 220, g: 168, b: 79 }
const clock = createAvatarClock()
const frameTime = () => document.timeline?.currentTime ?? performance.now()

/** Input that means somebody is here, wherever in the page it lands. */
const ACTIVITY_EVENTS = [
  "keydown",
  "pointerdown",
  "pointermove",
  "wheel",
  "scroll",
  "touchstart",
] as const

let lastActivity = 0
let hovering = 0
let watching = false

/** Full rate while anyone is here and for a moment after; the idle sample otherwise. */
const attention = () => hovering > 0 || performance.now() - lastActivity < AVATAR_AWAKE_MS
const cadence = (): AvatarCadence => (attention() ? "full" : "idle")

const scheduler = createAvatarScheduler(
  (frame) => requestAnimationFrame(frame),
  (handle) => cancelAnimationFrame(handle),
  { cadence },
)

/** Mark the page as alive: whoever moved, typed or changed the page is watching the faces on it. */
function noticed() {
  lastActivity = performance.now()
  scheduler.wake()
}

/**
 * One set of listeners for the whole app, installed by the first avatar and kept for the session:
 * a page with no avatar on it has nothing for them to pace.
 */
function watch() {
  if (watching) return

  watching = true

  for (const type of ACTIVITY_EVENTS) {
    window.addEventListener(type, noticed, { passive: true, capture: true })
  }

  // A running turn streams into the transcript, so content that keeps changing is as good a sign of
  // life as a keystroke. An idle page mutates nothing, so this costs nothing while nothing happens.
  new MutationObserver(noticed).observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
  })
}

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

    watch()
    noticed()

    let visible = false
    let focused = document.hasFocus()
    let stopClock: ((now: number) => void) | undefined
    let unsubscribe: (() => void) | undefined
    let instance: ReturnType<typeof createInstance> | undefined
    let shaded: AvatarCadence | undefined
    let over = false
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

    const pixelsForDisplay = () => avatarPixels(size, window.devicePixelRatio || 1)
    const draw = (target: CanvasRenderingContext2D, pixels: number) => {
      target.setTransform(pixels / 64, 0, 0, pixels / 64, 0, 0)
      target.clearRect(0, 0, 64, 64)
      const stillTime = profile.sculpture ? 0 : 0.6

      paintFrame(
        target,
        profile.frame(
          reduced ? stillTime : stillTime + clock.read(Number(frameTime())) * profile.speed,
        ),
        theme === "dark",
        color,
      )
    }
    const paint = () => {
      const pixels = pixelsForDisplay()

      resizeAvatarCanvas(stock, pixels)
      draw(ctx, pixels)
    }
    // Display size is not part of the identity: one painted frame serves every size it is shown at.
    const look = JSON.stringify([
      profile.state,
      profile.variant,
      profile.detail,
      profile.sculpture,
      profile.finish,
      theme,
      color,
    ])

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
            // The material's own frame drives geometry; there is no underlying live RAF. One
            // painted frame per identity per rendered frame serves every masked copy of it.
            const frame = paintSharedAvatar(look, pixelsForDisplay(), Number(frameTime()), draw)

            if (maskColor) {
              mask.save()
              mask.globalCompositeOperation = tintColor ? "source-atop" : "color"
              mask.globalAlpha = tintColor ? maskOpacity : 1
              mask.fillStyle = maskColor
              mask.fillRect(0, 0, width, height)
              mask.restore()
            }

            mask.drawImage(frame ?? stock, 0, 0, width, height)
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

    let shared: ReturnType<typeof joinAvatarFrame> | undefined

    /** A shader frame costs a render pass, so the material holds a still frame instead of sampling. */
    const runMaterial = (next: AvatarCadence) => {
      if (!instance || shaded === next) return

      shaded = next
      updateInstance(instance, { paused: next === "idle" })
    }

    const onFrame = (now: number) => {
      if (instance) {
        runMaterial(cadence())

        return
      }

      shared?.paint(stock, ctx, pixelsForDisplay(), now, draw)
    }

    const attach = () => {
      shared = instance ? undefined : joinAvatarFrame(look)
      unsubscribe = scheduler.subscribe(onFrame)
    }

    const detach = () => {
      unsubscribe?.()
      unsubscribe = undefined
      shared?.leave()
      shared = undefined
    }

    const sync = () => {
      const active = avatarMotionActive(
        visible,
        focused,
        document.visibilityState === "visible",
        reduced,
      )

      if (active && !stopClock) stopClock = clock.start(Number(frameTime()))
      else if (!active && stopClock) {
        stopClock(Number(frameTime()))
        stopClock = undefined
      }

      if (!active) {
        detach()
        runMaterial("idle")

        return
      }

      if (unsubscribe) return

      attach()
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
    const hover = (event: Event) => {
      const next = event.type === "pointerenter"

      if (next === over) return

      over = next
      hovering = next ? hovering + 1 : Math.max(0, hovering - 1)
      noticed()
    }

    observer.observe(stock)
    document.addEventListener("visibilitychange", sync)
    window.addEventListener("focus", focus)
    window.addEventListener("blur", blur)
    window.addEventListener("resize", resize)
    stock.addEventListener("pointerenter", hover)
    stock.addEventListener("pointerleave", hover)

    return () => {
      disposed = true
      stopClock?.(Number(frameTime()))
      clearTimeout(focusTimer)
      detach()
      observer.disconnect()
      document.removeEventListener("visibilitychange", sync)
      window.removeEventListener("focus", focus)
      window.removeEventListener("blur", blur)
      window.removeEventListener("resize", resize)
      stock.removeEventListener("pointerenter", hover)
      stock.removeEventListener("pointerleave", hover)

      // A row can unmount under the pointer; leaving that count raised would hold every orb on the
      // page at the full rate for the rest of the session.
      if (over) hovering = Math.max(0, hovering - 1)

      if (instance) destroyInstance(instance)
    }
  }, [stockRef, metalRef, profile, size, theme, advanced, reduced, tintColor])
}
