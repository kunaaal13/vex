import { AVATAR_IDLE_FRAME_MS } from "./avatar-motion"

/** Every animation frame while someone is here, or one sampled frame a second while nobody is. */
export type AvatarCadence = "full" | "idle"

/** The timing a scheduler cannot supply itself; a test passes fakes instead of a live clock. */
interface AvatarPacing {
  /** Asked each time the loop decides how to wait for its next frame. */
  cadence: () => AvatarCadence
  idleMs: number
  later: (run: () => void, ms: number) => ReturnType<typeof setTimeout>
  sooner: (handle: ReturnType<typeof setTimeout>) => void
}

const alwaysFull: AvatarPacing = {
  cadence: () => "full",
  idleMs: AVATAR_IDLE_FRAME_MS,
  later: (run, ms) => setTimeout(run, ms),
  sooner: (handle) => clearTimeout(handle),
}

/**
 * One cancellable frame request shared by every active avatar, at the cadence they are allowed.
 *
 * Listeners are called with the frame's own time, so an idle sample and an animation frame both
 * describe when the field was drawn; nothing else about a listener changes between the two.
 */
export function createAvatarScheduler(
  request: (frame: (now: number) => void) => number,
  cancel: (handle: number) => void,
  pacing: Partial<AvatarPacing> = {},
) {
  const { cadence, idleMs, later, sooner } = { ...alwaysFull, ...pacing }
  const listeners = new Set<(now: number) => void>()
  let pending: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  /** Hold exactly one wait: a frame request at full rate, a single timer while idle. */
  function wake() {
    if (listeners.size === 0) {
      if (pending !== null) cancel(pending)
      else if (timer !== null) sooner(timer)

      pending = null
      timer = null

      return
    }

    if (cadence() === "full") {
      if (timer !== null) sooner(timer)

      timer = null

      if (pending === null) pending = request(tick)

      return
    }

    if (pending !== null) cancel(pending)

    pending = null

    if (timer === null) timer = later(sampled, idleMs)
  }

  function tick(now: number) {
    pending = null
    emit(now)
  }

  function sampled() {
    timer = null
    // A timer is not a frame, so read the clock rather than reuse the one that armed the timer.
    emit(performance.now())
  }

  function emit(now: number) {
    for (const listener of listeners) listener(now)

    wake()
  }

  return {
    subscribe(frame: (now: number) => void) {
      listeners.add(frame)
      wake()

      return () => {
        listeners.delete(frame)
        wake()
      }
    },
    /** Something that may raise the cadence happened: a keystroke, a pointer, new content. */
    wake,
  }
}
