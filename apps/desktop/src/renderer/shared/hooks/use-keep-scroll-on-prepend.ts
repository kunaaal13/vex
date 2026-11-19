import { type RefObject, useLayoutEffect, useRef } from "react"

function anchor(element: HTMLElement, attribute: string | undefined, key: number | undefined) {
  if (!attribute || key === undefined) return null

  return element.querySelector(`[${attribute}="${key}"]`)
}

/**
 * Keeps what the reader sees in place when older items are added above it ("Load earlier"). Call
 * `hold()` just before loading; when `firstKey` (the first item's identity) changes, the scroller is
 * restored before paint. When supplied, `anchorAttribute` identifies the old first row so changes
 * in the rest of the list cannot move it.
 */
export function useKeepScrollOnPrepend(
  scroller: RefObject<HTMLElement | null>,
  firstKey: number | undefined,
  anchorAttribute?: string,
) {
  /** The distance from the end when `hold()` ran, and which first item was showing then. */
  const held = useRef<{
    fromEnd: number
    firstKey: number | undefined
    anchorTop: number | undefined
  } | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current
    const pending = held.current

    // Nothing held, or the earlier items have not arrived yet.
    if (!element || !pending || pending.firstKey === firstKey) return

    held.current = null
    const row = anchor(element, anchorAttribute, pending.firstKey)

    if (row && pending.anchorTop !== undefined) {
      const shift = row.getBoundingClientRect().top - pending.anchorTop

      element.scrollTo({ top: element.scrollTop + shift, behavior: "instant" })

      return
    }

    // Absolute, so it agrees with any adjustment the browser's own scroll anchoring made.
    element.scrollTo({ top: element.scrollHeight - pending.fromEnd, behavior: "instant" })
  }, [scroller, firstKey, anchorAttribute])

  function hold() {
    const element = scroller.current

    if (!element) return

    held.current = {
      fromEnd: element.scrollHeight - element.scrollTop,
      firstKey,
      anchorTop: anchor(element, anchorAttribute, firstKey)?.getBoundingClientRect().top,
    }
  }

  return hold
}
