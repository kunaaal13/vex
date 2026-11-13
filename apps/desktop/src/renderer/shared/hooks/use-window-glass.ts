import { useEffect, useSyncExternalStore } from "react"

import {
  applyWindowGlass,
  chooseWindowGlass,
  currentWindowGlass,
  subscribeWindowGlass,
} from "@/shared/lib/window-glass"

/** The window's glass (opacity and blur) and a setter; applies the saved one on mount. */
export function useWindowGlass() {
  const glass = useSyncExternalStore(subscribeWindowGlass, currentWindowGlass)

  useEffect(() => {
    applyWindowGlass(glass)
  }, [glass])

  return { glass, setGlass: chooseWindowGlass }
}
