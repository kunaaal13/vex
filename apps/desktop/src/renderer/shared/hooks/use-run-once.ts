import { useEffect, useEffectEvent, useRef } from "react"

/**
 * Runs `effect` once, after the component first mounts, and never again for that mount (React's
 * dev-mode double effects included). For one-time work with nothing to clean up: analytics, a
 * first fetch, focusing a field. `effect` always sees the latest props.
 */
export function useRunOnce(effect: () => void): void {
  const ran = useRef(false)

  const run = useEffectEvent(effect)

  useEffect(() => {
    if (ran.current) return

    ran.current = true
    run()
  }, [])
}
