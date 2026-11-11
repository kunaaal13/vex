import { useEffect } from "react"

import { useLatest } from "./use-latest"

/**
 * Calls `retire(previous)` when `key` changes after commit, and on unmount: for work that belongs
 * to one bot or conversation (requests in flight, pending refs) and must stop applying once the
 * key moves on.
 */
export function useRetireOnChange<K>(key: K, retire: (previous: K) => void): void {
  const latest = useLatest(retire)

  useEffect(() => {
    const current = key
    // This render's `retire`: it runs for the key it was given, even after a newer render.
    const retireThis = latest.current

    return () => retireThis(current)
  }, [key, latest])
}
