import { type RefObject, useEffect, useRef } from "react"

/** The longest step a frame may take, so a tab returning from the background does not jump. */
const MAX_STEP_S = 0.1

/**
 * Calls `frame(dtSeconds)` on every animation frame while the element is on screen and the page
 * is visible. `fpsCap` (0 for none) throttles it, e.g. for reduced motion.
 */
export function useVisibleLoop(
  ref: RefObject<HTMLElement | null>,
  frame: (dt: number) => void,
  { fpsCap = 0 }: { fpsCap?: number } = {},
) {
  const latest = useRef(frame)

  useEffect(() => {
    latest.current = frame
  })

  useEffect(() => {
    const element = ref.current

    if (!element) return undefined

    // One mutable record for the loop, so nothing outside it is reassigned.
    const view = { onScreen: true, handle: 0, last: 0 }
    const minStep = fpsCap > 0 ? 1 / fpsCap : 0

    const tick = (now: number) => {
      view.handle = requestAnimationFrame(tick)

      const dt = view.last === 0 ? 0 : (now - view.last) / 1000

      if (dt < minStep) return

      view.last = now

      if (view.onScreen && document.visibilityState === "visible") {
        latest.current(Math.min(dt, MAX_STEP_S))
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      view.onScreen = entry?.isIntersecting ?? true
    })

    observer.observe(element)
    view.handle = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(view.handle)
      observer.disconnect()
    }
  }, [ref, fpsCap])
}
