import { MODE_FRAMES, paintFrame, resolvePreset } from "thinking-orbs/engine"

/** The 2D orb, used when the browser cannot run the metal shader. */
export function startOrb(host: HTMLElement): boolean {
  const canvas = document.createElement("canvas")
  const probe = canvas.getContext("2d")

  if (!probe) return false

  const context = probe

  canvas.className = "mark-canvas mark-orb-canvas"
  host.append(canvas)

  const { mode, speed, opts: preset } = resolvePreset("composing", 64)
  const opts = {
    ...preset,
    segs: (preset.segs ?? 44) * 2,
  }
  const dark = matchMedia("(prefers-color-scheme: dark)")
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  let frame = 0
  let visible = true

  function draw(time: number) {
    const width = host.clientWidth

    if (!width) return

    const pixels = Math.round(width * Math.min(devicePixelRatio || 1, 2))

    if (canvas.width !== pixels) canvas.width = canvas.height = pixels

    context.setTransform(pixels / 64, 0, 0, pixels / 64, 0, 0)
    context.clearRect(0, 0, 64, 64)

    const orb = MODE_FRAMES[mode](64, time, opts)

    for (const dot of orb.dots) dot.r *= 0.4

    paintFrame(context, orb, dark.matches)
  }

  function tick(time: number) {
    draw((time / 1000) * speed)
    frame = requestAnimationFrame(tick)
  }

  function sync() {
    cancelAnimationFrame(frame)
    frame = 0

    if (reduced.matches || !visible || document.hidden) draw(0.6)
    else frame = requestAnimationFrame(tick)
  }

  new ResizeObserver(sync).observe(host)
  new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false
    sync()
  }).observe(host)
  dark.addEventListener("change", sync)
  reduced.addEventListener("change", sync)
  document.addEventListener("visibilitychange", sync)
  sync()

  return true
}
