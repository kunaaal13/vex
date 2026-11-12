import { type RefObject, useLayoutEffect, useRef } from "react"

/**
 * A ref that always holds the latest `value`, for callbacks registered once (a socket handler, a
 * plugin command) that must call the current prop. Read it in handlers, not during render.
 */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value)

  useLayoutEffect(() => {
    ref.current = value
  })

  return ref
}
