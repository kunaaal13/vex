type Schedule = (delayMs: number, expire: () => void) => () => void

const scheduleTimer: Schedule = (delayMs, expire) => {
  const timer = setTimeout(expire, delayMs)

  return () => clearTimeout(timer)
}

/** Native handoff events can be lost even when the originating command was accepted. */
export function handoffDeadline<T>(options: {
  started: Promise<unknown>
  ended: Promise<T>
  deadlineMs: number
  graceMs: number
  expire: () => T
  schedule?: Schedule
}) {
  const schedule = options.schedule ?? scheduleTimer
  let clear: (() => void) | undefined
  let settle: (() => void) | undefined
  let shortened = false
  let closed = false
  let generation = 0

  const deadline = new Promise<T>((resolve) => {
    settle = () => resolve(options.expire())
  })

  const reschedule = (delayMs: number) => {
    const selected = ++generation

    clear?.()
    clear = schedule(delayMs, () => {
      if (!closed && generation === selected) settle?.()
    })
  }

  reschedule(options.deadlineMs)

  const result = Promise.race([
    options.ended,
    options.started.then(() => options.ended),
    deadline,
  ]).finally(() => {
    closed = true
    clear?.()
  })

  return {
    result,
    finishSoon: () => {
      if (closed || shortened) return

      shortened = true
      reschedule(options.graceMs)
    },
  }
}
