import { useState } from "react"

/**
 * The value from the previous render where it was different (undefined at first). Kept in state,
 * so it is safe to read during render.
 */
export function usePrevious<T>(value: T): T | undefined {
  const [current, setCurrent] = useState(value)

  const [previous, setPrevious] = useState<T | undefined>(undefined)

  if (!Object.is(value, current)) {
    setPrevious(current)
    setCurrent(value)
  }

  return previous
}
