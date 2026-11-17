import { hasKey } from "@vex/core/shared/guards"

/**
 * A short tap of the phone's vibration motor, for a button that commits something (send, Allow,
 * Deny). Android browsers only; iOS web has no vibration, so elsewhere it does nothing.
 */
export function haptic(ms = 10): void {
  if (!hasKey(navigator, "vibrate")) return

  try {
    navigator.vibrate(ms)
  } catch {
    // Some browsers refuse it before the first tap; the button works the same.
  }
}
