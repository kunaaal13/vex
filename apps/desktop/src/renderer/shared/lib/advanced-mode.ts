const KEY = "vex-advanced-mode"
const listeners = new Set<() => void>()
let current: boolean | null = null

/** Read the per-device preference; unavailable or invalid storage uses the simple view. */
export function readAdvancedMode(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "true"
  } catch {
    return false
  }
}

/** The current shared preference, read once on first use. */
export function currentAdvancedMode(): boolean {
  current ??= readAdvancedMode()

  return current
}

/** Subscribe to preference changes in this app window. */
export function subscribeAdvancedMode(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

/** Change the preference everywhere immediately and remember it on this device. */
export function setAdvancedMode(enabled: boolean): void {
  current = enabled

  try {
    window.localStorage.setItem(KEY, String(enabled))
  } catch {
    // A blocked store keeps the preference for this session.
  }

  for (const listener of listeners) listener()
}
