import { useSyncExternalStore } from "react"
import { z } from "zod"

const key = "vex-background-style"
const backgroundStyle = z.enum(["dots", "dither"])

type BackgroundStyle = z.infer<typeof backgroundStyle>

const listeners = new Set<() => void>()
let current: BackgroundStyle | undefined

function read(): BackgroundStyle {
  try {
    return backgroundStyle.safeParse(window.localStorage.getItem(key)).data ?? "dots"
  } catch {
    return "dots"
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
    window.localStorage.setItem(key, current)
  } catch {
    // Storage is unavailable. Keep the choice for this session.
  }

  for (const listener of listeners) listener()
}

/** The shared Home and empty chat background, remembered on this device. */
export function useBackgroundStyle(): [BackgroundStyle, (value: string) => void] {
  const style = useSyncExternalStore(subscribe, snapshot)

  return [style, setStyle]
}
