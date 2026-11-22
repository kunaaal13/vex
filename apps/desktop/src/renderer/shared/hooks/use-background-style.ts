import { useSyncExternalStore } from "react"
import { z } from "zod"

/** The ambient texture behind Home and empty chats. Dot matrix is Vex's own. */
export const BACKGROUND_STYLES = ["plain", "dots", "dither", "grain"] as const

export type BackgroundStyle = (typeof BACKGROUND_STYLES)[number]

/** Each texture's name as the UI shows it. */
export const BACKGROUND_STYLE_NAMES: Record<BackgroundStyle, string> = {
  plain: "Plain",
  dots: "Dot matrix",
  dither: "Dither",
  grain: "Grain",
}

const DEFAULT_STYLE: BackgroundStyle = "dots"
const KEY = "vex-background-style"
const backgroundStyle = z.enum(BACKGROUND_STYLES)

const listeners = new Set<() => void>()
let current: BackgroundStyle | undefined

function read(): BackgroundStyle {
  try {
    return backgroundStyle.safeParse(window.localStorage.getItem(KEY)).data ?? DEFAULT_STYLE
  } catch {
    return DEFAULT_STYLE
  }
}

function snapshot(): BackgroundStyle {
  current ??= read()

  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

function setStyle(value: string): void {
  const result = backgroundStyle.safeParse(value)

  if (!result.success || result.data === snapshot()) return

  current = result.data

  try {
    window.localStorage.setItem(KEY, current)
  } catch {
    // Storage is unavailable. Keep the choice for this session.
  }

  for (const listener of listeners) listener()
}

/** The shared Home and empty chat texture, remembered on this device. */
export function useBackgroundStyle(): [BackgroundStyle, (value: string) => void] {
  const style = useSyncExternalStore(subscribe, snapshot)

  return [style, setStyle]
}
