import { useEffect, useEffectEvent } from "react"

type Target = Window | Document | HTMLElement | MediaQueryList | null | undefined

/**
 * Listens for `type` on `target` (default `document`) while mounted. The handler can change every
 * render without re-subscribing; pass `enabled: false` to stop listening.
 */
export function useEventListener<K extends keyof DocumentEventMap>(
  type: K,
  handler: (event: DocumentEventMap[K]) => void,
  {
    target,
    enabled = true,
    capture = false,
  }: { target?: Target; enabled?: boolean; capture?: boolean } = {},
): void {
  const onEvent = useEffectEvent((event: Event) => handler(event as DocumentEventMap[K]))

  useEffect(() => {
    const element = target === undefined ? document : target

    if (!enabled || !element) return undefined

    const listener = (event: Event) => onEvent(event)

    element.addEventListener(type, listener, capture)

    return () => element.removeEventListener(type, listener, capture)
  }, [type, target, enabled, capture])
}
