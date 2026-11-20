import { useSyncExternalStore } from "react"
import { z } from "zod"

const wallpaper = z.enum(["none", "grid"])

type Wallpaper = z.infer<typeof wallpaper>

const KEY = "vex-wallpaper"
const listeners = new Set<() => void>()
let current: Wallpaper | undefined

function read(): Wallpaper {
  try {
    return wallpaper.safeParse(localStorage.getItem(KEY)).data ?? "none"
  } catch {
    return "none"
  }
}

function snapshot(): Wallpaper {
  current ??= read()

  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

function choose(value: string): void {
  const result = wallpaper.safeParse(value)

  if (!result.success || result.data === snapshot()) return

  current = result.data

  const root = document.documentElement

  if (current === "none") root.removeAttribute("data-wallpaper")
  else root.dataset.wallpaper = current

  try {
    localStorage.setItem(KEY, current)
  } catch {
    // Storage can be blocked. Keep the choice until this page closes.
  }

  for (const listener of listeners) listener()
}

/** The device's wallpaper choice. Theme and texture use their own settings. */
export function useWallpaper() {
  const value = useSyncExternalStore(subscribe, snapshot)

  return [value, choose] as const
}
