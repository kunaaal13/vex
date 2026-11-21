/**
 * Shares one in-flight call per key within an isolate: callers that ask while it runs get the same
 * promise, and the next caller after it settles starts a fresh one.
 */
export function singleFlight<T>(): (key: string, start: () => Promise<T>) => Promise<T> {
  const pending = new Map<string, Promise<T>>()

  return (key, start) => {
    const running = pending.get(key)

    if (running) return running

    const started = start().finally(() => {
      pending.delete(key)
    })

    pending.set(key, started)

    return started
  }
}
