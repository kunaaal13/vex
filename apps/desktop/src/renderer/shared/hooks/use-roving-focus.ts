import type { RefObject } from "react"

import { isTyping, matchesHotkey } from "@/shared/lib/hotkeys"

import { useEventListener } from "./use-event-listener"

/** The attribute that marks an element `useRovingFocus` moves between. */
export const ROVING_ITEM = "data-roving-item"

/**
 * j / k move focus between inbox items in document order, starting at the first item.
 * Only active inside the list or with neutral body focus. Arrow keys keep scrolling the page.
 */
export function useRovingFocus(container: RefObject<HTMLElement | null>): void {
  useEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || isTyping(event.target)) return

    const forward = matchesHotkey(event, "j")

    if (!forward && !matchesHotkey(event, "k")) return

    const root = container.current
    const active = document.activeElement

    if (!root || (active !== document.body && !root.contains(active))) return

    const items = [...root.querySelectorAll<HTMLElement>(`[${ROVING_ITEM}]:not(:disabled)`)]
    const current = items.findIndex((item) => item.contains(active))
    const step = forward ? 1 : -1
    const next = current === -1 ? 0 : Math.min(items.length - 1, Math.max(0, current + step))
    const target = items[next]

    if (!target) return

    target.focus()

    if (document.activeElement !== target) return

    event.preventDefault()
    target.scrollIntoView({ block: "nearest" })
  })
}
