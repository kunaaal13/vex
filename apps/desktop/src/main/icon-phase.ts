/** Keeps the native orb's animation phase across hover pauses without advancing in the background. */
export function createIconPhase(speed: number) {
  let phase = 0.6
  let last: number | null = null

  return {
    current: () => phase,
    advance(now: number) {
      if (last !== null) phase += (Math.max(0, Math.min(100, now - last)) / 1000) * speed

      last = now

      return phase
    },
    pause() {
      last = null
    },
    reset() {
      phase = 0.6
      last = null
    },
  }
}
