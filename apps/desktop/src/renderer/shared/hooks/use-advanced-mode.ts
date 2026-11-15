import { useSyncExternalStore } from "react"

import {
  currentAdvancedMode,
  setAdvancedMode,
  subscribeAdvancedMode,
} from "@/shared/lib/advanced-mode"

/** The one per-device switch for optional technical controls. */
export function useAdvancedMode(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(subscribeAdvancedMode, currentAdvancedMode, () => false)

  return [enabled, setAdvancedMode]
}
