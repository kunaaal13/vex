import { useSyncExternalStore } from "react"

const KEY = "vex-composer-metal"
const listeners = new Set<() => void>()
let current: boolean | null = null

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "true"
  } catch {
    return false
  }
}

function snapshot(): boolean {
  current ??= read()

  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

function setEnabled(enabled: boolean): void {
  current = enabled

  try {
    window.localStorage.setItem(KEY, String(enabled))
  } catch {
    // Keep the preference for this session if storage is unavailable.
  }

  for (const listener of listeners) listener()
}

/** The optional metal treatment for the composer, shared across the app on this device. */
export function useComposerMetal(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(subscribe, snapshot, () => false)

  return [enabled, setEnabled]
}
