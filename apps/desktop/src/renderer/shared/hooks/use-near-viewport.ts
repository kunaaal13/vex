import { useEffect, useState, type RefObject } from "react"

const VIEWPORT_MARGIN = "1200px"

/**
 * Whether `ref`'s element has come near the viewport, and stays true after that.
 * Work that only shows on screen (code highlighting, say) uses this so a long thread pays for the
 * part a person can see instead of the whole transcript.
 */
export function useNearViewport<T extends Element>(ref: RefObject<T | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined")

  useEffect(() => {
    const element = ref.current

    if (near || !element || typeof IntersectionObserver === "undefined") return undefined

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return

        observer.disconnect()
        setNear(true)
      },
      { rootMargin: VIEWPORT_MARGIN },
    )

    observer.observe(element)

    return () => observer.disconnect()
  }, [ref, near])

  return near
}
