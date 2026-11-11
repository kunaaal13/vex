import { type RefObject, useLayoutEffect, useRef } from "react"

/**
 * Keeps what the reader sees in place when older items are added above it ("Load earlier"). Call
 * `hold()` just before loading; when `firstKey` (the first item's identity) changes, the scroller is
 * put back at the same distance from its end, before the browser paints.
 */
export function useKeepScrollOnPrepend(
  scroller: RefObject<HTMLElement | null>,
  firstKey: number | undefined,
) {
  /** The distance from the end when `hold()` ran, and which first item was showing then. */
  const held = useRef<{ fromEnd: number; firstKey: number | undefined } | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current
    const pending = held.current

    // Nothing held, or the earlier items have not arrived yet.
    if (!element || !pending || pending.firstKey === firstKey) return

    held.current = null
    // Absolute, so it agrees with any adjustment the browser's own scroll anchoring made.
    element.scrollTo({ top: element.scrollHeight - pending.fromEnd, behavior: "instant" })
  }, [scroller, firstKey])

  function hold() {
    const element = scroller.current

    if (element) held.current = { fromEnd: element.scrollHeight - element.scrollTop, firstKey }
  }

  return hold
}
