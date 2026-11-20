import { useLayoutEffect, useSyncExternalStore } from "react"
import { z } from "zod"

const wallpaper = z.enum(["none", "grid"])
const KEY = "vex-wallpaper"
const listeners = new Set<() => void>()
let current: z.infer<typeof wallpaper> | undefined

function read(): z.infer<typeof wallpaper> {
  try {
    return wallpaper.safeParse(localStorage.getItem(KEY)).data ?? "none"
  } catch {
    return "none"
  }
}

function snapshot(): z.infer<typeof wallpaper> {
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

/** Keeps the early document wallpaper in sync with the app and leaves sign-in plain. */
export function useWallpaperSync(onSignIn: boolean): void {
  const [saved] = useWallpaper()
  const visible = onSignIn ? "none" : saved

  useLayoutEffect(() => {
    const root = document.documentElement

    if (visible === "none") root.removeAttribute("data-wallpaper")
    else root.dataset.wallpaper = visible
  }, [visible])
}
