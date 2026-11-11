import { useEffect, useEffectEvent } from "react"

type Target = Window | Document | HTMLElement | MediaQueryList | null | undefined

/** Every event a document or window fires (`message` is window-only). */
type EventMap = DocumentEventMap & WindowEventMap

/** Whether `event` is the `type` event: the browser fires each listener with its own type. */
function isEventOf<K extends keyof EventMap>(type: K, event: Event): event is EventMap[K] {
  return event.type === type
}

/**
 * Listens for `type` on `target` (default `document`) while mounted. The handler can change every
 * render without re-subscribing; pass `enabled: false` to stop listening.
 */
export function useEventListener<K extends keyof EventMap>(
  type: K,
  handler: (event: EventMap[K]) => void,
  {
    target,
    enabled = true,
    capture = false,
  }: { target?: Target; enabled?: boolean; capture?: boolean } = {},
): void {
  const onEvent = useEffectEvent((event: Event) => {
    if (isEventOf(type, event)) handler(event)
  })

  useEffect(() => {
    const element = target === undefined ? document : target

    if (!enabled || !element) return undefined

    const listener = (event: Event) => onEvent(event)

    element.addEventListener(type, listener, capture)

    return () => element.removeEventListener(type, listener, capture)
  }, [type, target, enabled, capture])
}
