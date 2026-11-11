import { useEffect, useState } from "react"

/**
 * One component's async work, retired through `AbortSignal`s: a newer attempt, an explicit
 * `abort()` or unmount aborts the signals handed out before it.
 */
export interface Abortable {
  /** Retires the current attempt and returns the signal for a new one. */
  restart: () => AbortSignal
  /** The current attempt's signal, without retiring it; a fresh one after `abort()`. */
  signal: () => AbortSignal
  /** Retires the current attempt; later `signal()` calls start a fresh one. */
  abort: () => void
}

interface AbortScope extends Abortable {
  mount: () => void
  unmount: () => void
}

function createAbortScope(): AbortScope {
  let controller = new AbortController()

  let unmounted = false

  function fresh() {
    controller = new AbortController()

    // Work started after unmount must never apply, so its signal is born aborted.
    if (unmounted) controller.abort()

    return controller.signal
  }

  return {
    restart() {
      controller.abort()

      return fresh()
    },
    signal() {
      return controller.signal.aborted ? fresh() : controller.signal
    },
    abort() {
      controller.abort()
    },
    mount() {
      unmounted = false
    },
    unmount() {
      unmounted = true
      controller.abort()
    },
  }
}

/** The one stale-result guard: check `signal.aborted` after every await before applying a result. */
export function useAbortable(): Abortable {
  const [scope] = useState(createAbortScope)

  useEffect(() => {
    scope.mount()

    return () => scope.unmount()
  }, [scope])

  return scope
}
