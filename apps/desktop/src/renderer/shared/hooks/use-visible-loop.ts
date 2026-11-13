import { isNull } from "@kriyabot/shared/guards"
import { type RefObject, useCallback, useEffect, useRef } from "react"

import { useLatest } from "./use-latest"

/** The longest step a frame may take, so a tab returning from the background does not jump. */
const MAX_STEP_S = 0.1

const sleep = () => undefined

/** A running loop: whether its element is on screen, its pending frame, and the last frame's time. */
interface LoopState {
  visible: boolean
  handle: number
  last: number | null
}

/**
 * Calls `frame(dtSeconds)` on every animation frame while the element is on screen and the page
 * is visible. `fpsCap` (0 for none) throttles it, e.g. for reduced motion. A frame that returns
 * false puts the loop to sleep until the returned `wake()` is called or visibility changes; call
 * `wake()` after the inputs a sleeping frame reads have changed.
 */
export function useVisibleLoop(
  ref: RefObject<HTMLElement | null>,
  frame: (dt: number) => boolean | void,
  { fpsCap = 0 }: { fpsCap?: number } = {},
): () => void {
  const latest = useLatest(frame)

  const resume = useRef<() => void>(sleep)

  useEffect(() => {
    const element = ref.current

    if (!element) return undefined

    const loop: LoopState = {
      visible: false,
      handle: 0,
      last: null,
    }

    const minStep = fpsCap > 0 ? 1 / fpsCap : 0

    function pause() {
      cancelAnimationFrame(loop.handle)
      loop.handle = 0
      loop.last = null
    }

    function tick(now: number) {
      loop.handle = 0

      const last = loop.last
      const dt = isNull(last) ? 0 : (now - last) / 1000

      if (isNull(last) || dt >= minStep) {
        loop.last = now

        if (latest.current(Math.min(dt, MAX_STEP_S)) === false) {
          // Asleep: the next wake starts a fresh clock rather than one long step.
          loop.last = null

          return
        }
      }

      loop.handle = requestAnimationFrame(tick)
    }

    function wake() {
      if (!loop.visible || document.visibilityState !== "visible") {
        pause()

        return
      }

      if (!loop.handle) loop.handle = requestAnimationFrame(tick)
    }

    const observer = new IntersectionObserver(([entry]) => {
      loop.visible = entry?.isIntersecting ?? false
      wake()
    })

    observer.observe(element)
    document.addEventListener("visibilitychange", wake)
    resume.current = wake

    return () => {
      resume.current = sleep
      pause()
      observer.disconnect()
      document.removeEventListener("visibilitychange", wake)
    }
  }, [ref, fpsCap, latest])

  return useCallback(() => resume.current(), [])
}
