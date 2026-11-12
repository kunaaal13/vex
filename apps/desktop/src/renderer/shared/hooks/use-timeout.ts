import { useEffect, useEffectEvent } from "react"

/** Calls `callback` once after `ms`; `null` cancels it, and a new `ms` restarts the wait. */
export function useTimeout(callback: () => void, ms: number | null): void {
  const fire = useEffectEvent(callback)

  useEffect(() => {
    if (ms === null) return undefined

    const id = setTimeout(() => fire(), ms)

    return () => clearTimeout(id)
  }, [ms])
}
