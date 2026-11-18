import { useEffect, useState, type RefObject } from "react"

/** Where an element counts as near enough to do its expensive work; a screenful of slack. */
const DEFAULT_MARGIN = "1200px"

/**
 * Whether `ref`'s element has come within `margin` of the viewport, and stays true after that.
 * Work that only shows on screen (code highlighting, say) uses this so a long thread pays for the
 * part a person can see instead of the whole transcript.
 */
export function useNearViewport<T extends Element>(
  ref: RefObject<T | null>,
  margin = DEFAULT_MARGIN,
): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined")

  useEffect(() => {
    const element = ref.current

    if (near || !element || typeof IntersectionObserver === "undefined") return undefined

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true)
      },
      { rootMargin: margin },
    )

    observer.observe(element)

    return () => observer.disconnect()
  }, [ref, margin, near])

  return near
}
