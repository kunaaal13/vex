import { useEffect, useEffectEvent } from "react"

/** Calls `callback` every `ms` while mounted; `null` pauses it. Always calls the latest callback. */
export function useInterval(callback: () => void, ms: number | null): void {
  const tick = useEffectEvent(callback)

  useEffect(() => {
    if (ms === null) return undefined

    const id = setInterval(() => tick(), ms)

    return () => clearInterval(id)
  }, [ms])
}
