/** One cancellable frame request shared by all active stock avatars. */
export function createAvatarScheduler(
  request: (frame: (now: number) => void) => number,
  cancel: (handle: number) => void,
) {
  const listeners = new Set<(now: number) => void>()
  let pending: number | null = null

  function tick(now: number) {
    pending = null

    for (const listener of listeners) listener(now)

    if (listeners.size > 0) pending = request(tick)
  }

  return {
    subscribe(frame: (now: number) => void) {
      listeners.add(frame)

      if (pending === null) pending = request(tick)

      return () => {
        listeners.delete(frame)

        if (listeners.size === 0 && pending !== null) {
          cancel(pending)
          pending = null
        }
      }
    },
  }
}
