import { useEffect, useState } from "react"

/** `value`, but only once it has stopped changing for `ms` (search boxes, filters). */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)

    return () => clearTimeout(id)
  }, [value, ms])

  return settled
}
