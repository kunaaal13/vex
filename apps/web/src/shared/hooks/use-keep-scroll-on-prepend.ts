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
  const fromEnd = useRef<number | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current

    const distance = fromEnd.current

    if (!element || distance === null) return

    fromEnd.current = null
    // Absolute, so it agrees with any adjustment the browser's own scroll anchoring made.
    element.scrollTo({ top: element.scrollHeight - distance, behavior: "instant" })
  }, [scroller, firstKey])

  function hold() {
    const element = scroller.current

    if (element) fromEnd.current = element.scrollHeight - element.scrollTop
  }

  return hold
}
