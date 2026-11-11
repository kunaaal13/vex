import { errorMessage } from "@kriyabot/shared/errors"
import { isNull } from "@kriyabot/shared/guards"
import { useEffect, useEffectEvent } from "react"

/**
 * Polls every `delay` ms without overlap; `null` pauses. The callback owns its error state: a
 * rejection is logged in development and the next tick still runs. `signal` aborts when the poll
 * pauses or unmounts, so a late result can be dropped.
 */
export function useAsyncPoll(
  callback: (signal: AbortSignal) => Promise<void>,
  delay: number | null,
): void {
  const poll = useEffectEvent(callback)

  useEffect(() => {
    if (isNull(delay)) return undefined

    const every = delay

    const controller = new AbortController()

    let timer: ReturnType<typeof setTimeout> | undefined

    function report(cause: unknown) {
      if (import.meta.env.DEV) console.warn("Poll failed", errorMessage(cause, "unknown"))
    }

    function tick() {
      void poll(controller.signal)
        .catch(report)
        .finally(() => {
          if (!controller.signal.aborted) timer = setTimeout(tick, every)
        })
    }

    timer = setTimeout(tick, every)

    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [delay])
}
