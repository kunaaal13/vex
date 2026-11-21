import { isUndefined } from "@vex/core/utils/guards"
import { cn } from "cn"
import { type CSSProperties, useEffect, useEffectEvent, useRef } from "react"

import { createField, CURSOR_R } from "./ambient-field"

/** 30fps: this is ambient, not an animation anyone is watching. */
const FRAME_MS = 33

/**
 * Surfaces where the field must stay a single static frame: reduced-motion users, and narrow
 * layouts (phones and small windows get the lightest, still variant).
 */
const STILL_QUERY = "(prefers-reduced-motion: reduce), (max-width: 700px)"

/** The `--dot-ink` alpha at which the field draws exactly as tuned. */
const DOT_INK_BASE = 0.5

/**
 * The host's text colour is `--dot-ink`, so the browser resolves the token to `rgb()` or `rgba()`
 * whatever form the built stylesheet wrote it in (the minifier turns it into hex).
 */
const INK_STYLE = { color: "var(--dot-ink)" } satisfies CSSProperties

/** A resolved `rgb()` or `rgba()` colour's channels and alpha, or null when it is not one. */
export function parseInk(value: string) {
  const match = value.match(
    /^\s*rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+))?\s*\)\s*$/,
  )

  if (!match) return null

  const rgb = [Number(match[1]), Number(match[2]), Number(match[3])] as const
  const alpha = isUndefined(match[4]) ? 1 : Number(match[4])

  return { rgb, alpha }
}

/**
 * The ambient field: a grid of dots breathing in slow radial waves, brightening and leaning
 * toward the cursor when it passes through. Pure decoration.
 *
 * Honors reduced motion and narrow layouts by painting one static frame with no pointer response,
 * and stops its loop entirely when the tab is hidden, the window is unfocused and the cursor halo
 * has faded, or the surface is scrolled out of view.
 */
export function AmbientDots({
  className,
  enabled = true,
}: {
  className?: string
  enabled?: boolean
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const updateRef = useRef<((on: boolean) => void) | null>(null)
  const isEnabled = useEffectEvent(() => enabled)

  useEffect(() => {
    const host = hostRef.current

    if (!host) return undefined

    // A throwaway canvas for the attempt. It is never the one in the document: React owns `host`
    // and nothing else, so a canvas that fails to get a context can be replaced without leaving
    // React holding a detached node.
    const probe = document.createElement("canvas")

    probe.className = "pointer-events-none absolute inset-0 h-full w-full"

    const attempt = createField(probe)

    if (!attempt) return undefined

    const canvas = attempt.canvas
    const renderer = attempt.renderer

    host.replaceChildren(canvas)

    let rgb: readonly [number, number, number] = [235, 238, 241]
    let alphaScale = 1

    // The field draws in `--dot-ink`, the token every look derives, so a preset tints the field
    // the way it tints the preview. Its alpha is the field's strength: 0.5 is the field as tuned on
    // a dark surface, and a light look carries more ink because ink washes out on a light surface.
    const readTheme = () => {
      const ink = parseInk(getComputedStyle(host).color)

      if (!ink) return

      rgb = ink.rgb
      alphaScale = ink.alpha / DOT_INK_BASE
    }

    readTheme()

    const still = window.matchMedia(STILL_QUERY)

    let raf = 0
    let visible = false
    let last = 0
    let t = Math.random() * 10_000
    // Cursor state in canvas space; smoothed so the field glides to it.
    let targetX = -1e4
    let targetY = -1e4
    let curX = -1e4
    let curY = -1e4
    let curActive = 0
    let pointerX = 0
    let pointerY = 0
    let pointerPending = false
    // Dwell decay: after the cursor settles, the halo fades over ~15s to a faint residual instead
    // of staying lit — reads ambient, not sticky.
    let lastMove = performance.now()

    const paint = () => {
      if (!isEnabled()) return

      const width = canvas.clientWidth
      const height = canvas.clientHeight

      if (width === 0 || height === 0) return

      if (pointerPending) {
        pointerPending = false

        const rect = canvas.getBoundingClientRect()
        const x = pointerX - rect.left
        const y = pointerY - rect.top
        const inRange =
          x > -CURSOR_R && x < rect.width + CURSOR_R && y > -CURSOR_R && y < rect.height + CURSOR_R

        targetX = inRange ? x : -1e4
        targetY = inRange ? y : -1e4
      }

      // Ease the smoothed cursor toward the target; ~0.35/frame ≈ 80ms settle — quick enough that
      // the halo feels like it tracks, not trails.
      curX += (targetX - curX) * 0.35
      curY += (targetY - curY) * 0.35

      // Full lift for the first ~4s, then a linear fade to a 0.12 floor over the next ~11s.
      // Moving the cursor re-arms it via lastMove.
      const dwell = performance.now() - lastMove
      const dwellFade = dwell < 4000 ? 1 : Math.max(0.12, 1 - (dwell - 4000) / 11000)

      curActive += ((targetX > -9999 ? dwellFade : 0) - curActive) * 0.15

      renderer.draw({
        width,
        height,
        dpr: window.devicePixelRatio || 1,
        t,
        curX,
        curY,
        curActive,
        rgb,
        alphaScale,
      })
    }

    const onPointer = (event: PointerEvent) => {
      if (!isEnabled() || still.matches || !visible) return

      lastMove = performance.now()
      pointerX = event.clientX
      pointerY = event.clientY
      pointerPending = true
    }

    const onLeave = () => {
      pointerPending = false
      targetX = -1e4
      targetY = -1e4
    }

    const observer = new ResizeObserver(() => paint())

    observer.observe(canvas)

    // Re-read the ink colour when the theme flips — the canvas outlives the class change on
    // <html>, and stale white dots vanish on a light surface. A preset change writes inline
    // custom properties rather than a class, so `style` has to be watched as well.
    const themeWatcher = new MutationObserver(() => {
      readTheme()
      paint()
    })

    themeWatcher.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    })

    // Under the System appearance the stylesheet switches the token with the OS, and nothing on
    // <html> changes, so the OS flip is watched as well.
    const scheme = window.matchMedia("(prefers-color-scheme: dark)")
    const onScheme = () => {
      readTheme()
      paint()
    }

    scheme.addEventListener("change", onScheme)

    paint()

    // Only run while someone can be looking and the surface is allowed to move: stop the loop
    // entirely when the tab is hidden, the window loses focus (after the cursor halo has faded
    // out), or the surface is still. The `still` change listener covers resizes across the
    // breakpoint and OS motion-setting flips.
    const awake = () =>
      isEnabled() &&
      visible &&
      !still.matches &&
      !document.hidden &&
      (document.hasFocus() || curActive > 0.002)

    const tick = (now: number) => {
      if (!awake()) {
        raf = 0

        return
      }

      raf = requestAnimationFrame(tick)

      if (now - last < FRAME_MS) return

      last = now
      t += FRAME_MS
      paint()
    }

    const wake = () => {
      if (raf === 0 && awake()) raf = requestAnimationFrame(tick)
    }

    updateRef.current = (on) => {
      if (on) {
        paint()
        wake()

        return
      }

      cancelAnimationFrame(raf)
      raf = 0
      targetX = targetY = curX = curY = -1e4
      pointerPending = false
      curActive = 0
    }

    const onStillChange = () => {
      if (!still.matches) {
        wake()

        return
      }

      // Freeze clean: a halo lit when the surface narrowed would otherwise stay painted forever —
      // drop the cursor and repaint one neutral frame.
      targetX = targetY = curX = curY = -1e4
      pointerPending = false
      curActive = 0
      paint()
    }

    // Mounted empty panes can be hidden or scrolled out of view. Do not keep their animation loops
    // alive merely because the application has focus.
    const visibility = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting)

      if (visible) wake()
      else onLeave()
    })

    visibility.observe(canvas)
    window.addEventListener("focus", wake)
    document.addEventListener("visibilitychange", wake)
    still.addEventListener("change", onStillChange)
    // The canvas itself is pointer-events-none; track the pointer globally.
    window.addEventListener("pointermove", onPointer, { passive: true })
    document.documentElement.addEventListener("pointerleave", onLeave)
    window.addEventListener("blur", onLeave)

    return () => {
      updateRef.current = null
      cancelAnimationFrame(raf)
      renderer.dispose()
      host.replaceChildren()
      window.removeEventListener("focus", wake)
      document.removeEventListener("visibilitychange", wake)
      still.removeEventListener("change", onStillChange)
      observer.disconnect()
      visibility.disconnect()
      themeWatcher.disconnect()
      scheme.removeEventListener("change", onScheme)
      window.removeEventListener("pointermove", onPointer)
      document.documentElement.removeEventListener("pointerleave", onLeave)
      window.removeEventListener("blur", onLeave)
    }
  }, [])

  useEffect(() => updateRef.current?.(enabled), [enabled])

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      data-ambient-dots=""
      style={INK_STYLE}
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full [mask-image:radial-gradient(ellipse_85%_85%_at_50%_50%,#000_40%,transparent_82%)]",
        className,
        !enabled && "hidden",
      )}
    />
  )
}
