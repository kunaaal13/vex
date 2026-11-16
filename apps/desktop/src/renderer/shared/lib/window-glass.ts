import { z } from "zod"

import { desktopBridge } from "./desktop"
import { readWithLegacy } from "./legacy-keys"

/**
 * How see-through the desktop app's window is (macOS): how opaque its surfaces are drawn, and how
 * strongly the desktop behind them is blurred. Kept per device in localStorage.
 */
export const WindowGlass = z.object({
  /** Whether the window is see-through at all; off, it is solid. */
  enabled: z.boolean().default(true),
  /** Only the sidebar is see-through; the page stays solid. */
  sidebarOnly: z.boolean().default(false),
  /** Surface opacity, in percent: 100 is solid. */
  opacity: z.number().int().min(50).max(100),
  /** Blur behind the window, in points (the window server's radius). */
  blur: z.number().int().min(0).max(64),
})

export type WindowGlass = z.infer<typeof WindowGlass>

export const DEFAULT_WINDOW_GLASS: WindowGlass = {
  enabled: true,
  sidebarOnly: false,
  opacity: 90,
  blur: 64,
}

/** What the stylesheet keys on (`html[data-glass]`): solid, sidebar only, or the whole window. */
export function glassMode(glass: WindowGlass): "off" | "sidebar" | "full" {
  if (!glass.enabled) return "off"

  return glass.sidebarOnly ? "sidebar" : "full"
}

const STORAGE_KEY = "vex-window-glass"

/** The saved glass, or the default when none is saved or storage is unavailable. */
function readGlass(): WindowGlass {
  try {
    const raw = readWithLegacy(STORAGE_KEY, localStorage)

    return raw === null
      ? DEFAULT_WINDOW_GLASS
      : (WindowGlass.safeParse(JSON.parse(raw)).data ?? DEFAULT_WINDOW_GLASS)
  } catch {
    return DEFAULT_WINDOW_GLASS
  }
}

/** Puts the glass on the window: the page's surface opacity and the app's blur. */
export function applyWindowGlass(glass: WindowGlass): void {
  const root = document.documentElement

  root.dataset["glass"] = glassMode(glass)
  root.style.setProperty("--window-opacity", `${glass.opacity}%`)
  void desktopBridge()?.setWindowBlur({ radius: glass.enabled ? glass.blur : 0 })
}

let current: WindowGlass | null = null

const listeners = new Set<() => void>()

/** The shared glass setting; read from storage on first use. */
export function currentWindowGlass(): WindowGlass {
  current ??= readGlass()

  return current
}

/** Calls `listener` whenever the glass changes; returns the unsubscribe. */
export function subscribeWindowGlass(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

/** Sets, applies and saves the glass, and tells every subscriber. */
export function chooseWindowGlass(glass: WindowGlass): void {
  current = glass
  applyWindowGlass(glass)

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(glass))
  } catch {
    // Storage blocked: the choice lasts this visit only.
  }

  for (const listener of listeners) listener()
}
