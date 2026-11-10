// After synara apps/web/src/hooks/useThrottledStreamingValue.ts.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { isNull } from "@kriyabot/shared/guards"
import { useEffect, useRef, useState } from "react"

/**
 * Passes a fast-changing value through at most once per `intervalMs` while `active`, always
 * delivering the last value. Used to re-highlight a growing code block a few times a second
 * instead of on every streamed token. When `active` is false the value passes straight through.
 */
export function useThrottledValue<T>(value: T, active: boolean, intervalMs: number): T {
  const [throttled, setThrottled] = useState(value)

  const lastCommitAtRef = useRef(0)

  const timerRef = useRef<number | null>(null)

  const latestRef = useRef(value)

  useEffect(() => {
    latestRef.current = value

    // A scheduled commit reads the latest value when it fires.
    if (!active || !isNull(timerRef.current)) {
      return
    }

    const wait = Math.max(0, intervalMs - (performance.now() - lastCommitAtRef.current))

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      lastCommitAtRef.current = performance.now()
      setThrottled(latestRef.current)
    }, wait)
  }, [active, intervalMs, value])

  useEffect(
    () => () => {
      if (!isNull(timerRef.current)) {
        window.clearTimeout(timerRef.current)
      }
    },
    [],
  )

  return active ? throttled : value
}
