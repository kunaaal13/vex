import { join } from "node:path"

import type { RunnerLog } from "@kriyabot/runner/log"
import { errorMessage } from "@kriyabot/shared/errors"
import type { BrowserWindow } from "electron"

/** Apple's own frosted material: the fallback when the adjustable blur is unavailable. */
const FALLBACK_VIBRANCY = "under-window"

/** The blur the window opens with, before the page sends the saved one. */
export const DEFAULT_WINDOW_BLUR = 64

interface BlurAddon {
  setBlurRadius: (handle: Buffer, radius: number) => boolean
}

/** `undefined` until first needed, then the addon or null when it could not load. */
let addon: BlurAddon | null | undefined

/** Loads `window-blur.node`, built beside `main.js` by `scripts/build.ts` (macOS only). */
function loadAddon(log: RunnerLog): BlurAddon | null {
  if (addon !== undefined) return addon

  addon = null

  try {
    const module: { exports: Partial<BlurAddon> } = { exports: {} }

    process.dlopen(module, join(import.meta.dirname, "window-blur.node"))

    const { setBlurRadius } = module.exports

    if (typeof setBlurRadius === "function") addon = { setBlurRadius }
  } catch (cause) {
    log.info(`Window blur unavailable, using vibrancy: ${errorMessage(cause, "load failed")}`)
  }

  return addon
}

/**
 * Frosts the window behind the page (macOS): the desktop shows through the page's see-through
 * surfaces, blurred by `radius` points. Without the addon, or if the window server refuses, the
 * window keeps Apple's vibrancy instead, which still reads as glass.
 */
export function applyWindowBlur(window: BrowserWindow, radius: number, log: RunnerLog): void {
  if (process.platform !== "darwin" || window.isDestroyed()) return

  const blur = loadAddon(log)

  if (blur) {
    window.setVibrancy(null)

    if (blur.setBlurRadius(window.getNativeWindowHandle(), radius)) return
  }

  window.setVibrancy(FALLBACK_VIBRANCY)
}
