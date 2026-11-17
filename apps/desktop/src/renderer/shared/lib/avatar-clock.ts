/** Shared elapsed motion time: mounting or hiding a copy never resets its identity's phase. */
export function createAvatarClock() {
  let active = 0
  let elapsed = 0
  let previous: number | null = null

  function read(now: number) {
    if (active > 0 && previous !== null)
      elapsed += Math.max(0, Math.min(100, now - previous)) / 1000

    if (active > 0) previous = now

    return elapsed
  }

  return {
    read,
    start(now: number) {
      read(now)

      if (active === 0) previous = now

      active++
      let stopped = false

      return (time: number) => {
        if (stopped) return

        read(time)
        stopped = true
        active--

        if (active === 0) previous = null
      }
    },
  }
}
