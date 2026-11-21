/**
 * The hero mark in its two states — the living dotted orb at rest, the metal disc
 * once a person engages with the action — and the change between them.
 *
 * One clock drives both surfaces while they change, so the dots are cut from the
 * very frame of metal that is fading: the mark changes substance instead of one
 * picture replacing another. Reduced motion switches states with no tween, and
 * every loop stops when the tab is hidden, the mark is off screen, or the window
 * loses focus.
 */
import type { Mark } from "./mark"
import type { Orb } from "./orb"

export interface Hero {
  /** Ask for the metal disc (true) or the resting dotted orb (false). */
  setMetal(on: boolean): void
  destroy(): void
}

const MORPH_MS = 620

function smoothstep(from: number, to: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))

  return t * t * (3 - 2 * t)
}

export function startHero(host: HTMLElement): Hero {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  let mark: Mark | null = null
  let orb: Orb | null = null
  let want = 1
  let melt = 1
  let from = 1
  let started = 0
  let metalBase = 0
  let clock = 0
  let lastTick = 0
  let frame = 0
  let onScreen = true
  let fallback = false
  let dead = false

  function clear() {
    cancelAnimationFrame(frame)
    frame = 0
  }

  function still() {
    return reduced.matches || document.hidden || !onScreen || !document.hasFocus()
  }

  async function loadOrb() {
    const { startOrb } = await import("./orb")

    if (dead) return

    orb = startOrb(host)
    gate()
  }

  function mountOrb() {
    if (orb) return

    void loadOrb().catch(() => undefined)
  }

  function paintOrb(source: HTMLCanvasElement | null) {
    if (!orb) return

    orb.canvas.style.visibility = melt > 0.002 ? "visible" : "hidden"
    orb.draw(melt, clock, source)
  }

  /**
   * Whether a canvas is painting the state `want` asks for. While it is not — the orb
   * chunk still loading, or the orb chunk gone for good — `.mark-face` stays visible, so
   * the mark is never blank and, with no orb to animate, no loop runs.
   */
  function live() {
    return want === 0 ? mark !== null : orb !== null
  }

  function syncLive() {
    host.classList.toggle("is-live", live())
  }

  function tickOrb(now: number) {
    const dt = Math.min(0.05, (now - lastTick) / 1000)

    lastTick = now
    frame = requestAnimationFrame(tickOrb)
    clock += dt
    paintOrb(null)
  }

  function tickMorph(now: number) {
    const t = Math.min(1, (now - started) / MORPH_MS)
    const dt = Math.min(0.05, (now - lastTick) / 1000)

    lastTick = now
    clock += dt
    melt = from + (want - from) * (1 - (1 - t) ** 3)
    frame = requestAnimationFrame(tickMorph)

    if (mark) {
      mark.canvas.style.opacity = `${smoothstep(0, 0.62, 1 - melt)}`
      mark.paintAt(metalBase + (now - started) / 1000)
    }

    paintOrb(melt < 1 && mark ? mark.canvas : null)

    if (t >= 1) rest()
  }

  /** Put both surfaces where `want` says, with no tween. */
  function rest() {
    clear()
    melt = want
    syncLive()

    if (want === 1) {
      mark?.setActive(false)

      if (mark) mark.canvas.style.opacity = "0"

      if (!orb) return

      paintOrb(null)

      if (still()) return

      lastTick = performance.now()
      frame = requestAnimationFrame(tickOrb)

      return
    }

    // Without a WebGL surface there is no disc to settle into, so the orb is the mark.
    if (!mark) return

    mark.setActive(true)
    mark.canvas.style.opacity = "1"
    paintOrb(mark.canvas)
  }

  function gate() {
    if (dead) return

    if (still() || Math.abs(melt - want) < 0.001) {
      rest()

      return
    }

    if (!mark || !orb) {
      rest()

      return
    }

    clear()

    mark.setActive(false)
    from = melt
    metalBase = mark.time
    started = performance.now()
    lastTick = started
    frame = requestAnimationFrame(tickMorph)
  }

  function setMetal(on: boolean) {
    want = on && !fallback ? 0 : 1

    if (!dead) gate()
  }

  function onChange() {
    gate()
  }

  const viewport = new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? false
    gate()
  })

  viewport.observe(host)

  document.addEventListener("visibilitychange", onChange)
  window.addEventListener("focus", onChange)
  window.addEventListener("blur", onChange)
  reduced.addEventListener("change", onChange)

  mountOrb()

  async function loadMark() {
    const { startMark } = await import("./mark")

    if (dead) return

    mark = startMark(host, {
      onFail: () => {
        mark = null
        fallback = true
        want = 1
        rest()
      },
    })

    fallback = !mark
    want = fallback ? 1 : want
    gate()
  }

  void loadMark().catch(() => {
    fallback = true
    want = 1
    gate()
  })

  return {
    setMetal,
    destroy() {
      dead = true
      clear()
      viewport.disconnect()
      document.removeEventListener("visibilitychange", onChange)
      window.removeEventListener("focus", onChange)
      window.removeEventListener("blur", onChange)
      reduced.removeEventListener("change", onChange)
      mark?.destroy()
      orb?.destroy()
    },
  }
}
