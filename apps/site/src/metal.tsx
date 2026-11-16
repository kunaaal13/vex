import { isMetalFxSupported, MetalFx } from "metal-fx"
import { createRoot } from "react-dom/client"

const FRAME_MS = 1000 / 60 - 2

declare global {
  var vexMetalFrameMs: number | undefined
}

globalThis.vexMetalFrameMs = FRAME_MS

/** Adds the app's metal ring to the existing form without replacing its controls. */
export function startMetal() {
  const host = document.querySelector<HTMLElement>("[data-metal]")
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)")
  const light = matchMedia("(prefers-color-scheme: light)")

  if (!host || !isMetalFxSupported() || reducedMotion.matches) return

  const mount = document.createElement("div")

  mount.className = "metal-mount"
  host.before(mount)

  const adopt = (slot: HTMLDivElement | null) => {
    if (!slot || host.parentElement === slot) return

    const focused = host.contains(document.activeElement) ? document.activeElement : null

    slot.style.borderRadius = getComputedStyle(host).borderRadius
    slot.append(host)

    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
  const root = createRoot(mount)
  const draw = () => {
    root.render(
      <MetalFx
        variant="button"
        preset="silver"
        theme={light.matches ? "light" : "dark"}
        strength={0.9}
        paused={reducedMotion.matches}
        disableGlow
        normalizeHostStyles={false}
        className="metal-ring"
      >
        <div ref={adopt} className="metal-slot" />
      </MetalFx>,
    )
  }

  draw()
  reducedMotion.addEventListener("change", draw)
  light.addEventListener("change", draw)
}
