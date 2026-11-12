import { type RefObject, useCallback } from "react"

import { useHotkey } from "./use-hotkey"

/** The attribute that marks an element `useRovingFocus` moves between. */
export const ROVING_ITEM = "data-roving-item"

/**
 * j / k move focus between the `[data-roving-item]` elements inside `container`, in
 * document order, like a mail client. The first press lands on the first item. Ignored while typing; arrow keys keep scrolling the page.
 */
export function useRovingFocus(container: RefObject<HTMLElement | null>): void {
  const move = useCallback(
    (step: 1 | -1) => {
      const root = container.current

      if (!root) return

      const items = [...root.querySelectorAll<HTMLElement>(`[${ROVING_ITEM}]`)]
      const current = items.findIndex((item) => item.contains(document.activeElement))
      const next = current === -1 ? 0 : Math.min(items.length - 1, Math.max(0, current + step))
      const target = items[next]

      target?.focus()
      target?.scrollIntoView({ block: "nearest" })
    },
    [container],
  )

  useHotkey("j", () => move(1))
  useHotkey("k", () => move(-1))
}
