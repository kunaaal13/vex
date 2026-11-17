import type { AvatarSource, OrbLook } from "@vex/core/protocol/bot-avatars"
import { errorMessage } from "@vex/core/shared/errors"

interface AvatarInput {
  name: string
  role: string
}

interface AvatarResult {
  avatar: OrbLook
  source: AvatarSource
}

interface AvatarSnapshot {
  avatar: OrbLook | null
  source: AvatarSource | null
  error: string | null
  loading: boolean
  pending: boolean
}

interface Scheduler {
  schedule: (callback: () => void, delay: number) => () => void
}

interface Waiter {
  resolve: (avatar: OrbLook) => void
  reject: (error: Error) => void
}

interface Draft {
  input: AvatarInput
  key: string
  avatar: OrbLook | null
  waiters: Waiter[]
}

const scheduler: Scheduler = {
  schedule(callback, delay) {
    const timer = setTimeout(callback, delay)

    return () => clearTimeout(timer)
  },
}

/** Owns debounced avatar requests and submission waiters for one new-bot page. */
export function createAvatarPreview(
  request: (input: AvatarInput) => Promise<AvatarResult>,
  clock: Scheduler = scheduler,
) {
  let snapshot: AvatarSnapshot = {
    avatar: null,
    source: null,
    error: null,
    loading: false,
    pending: false,
  }
  const listeners = new Set<() => void>()
  let draft: Draft | null = null
  let active: Draft | null = null
  let cancelDebounce: (() => void) | null = null
  let cancelLoading: (() => void) | null = null
  let ready = false
  let composing = false
  let running = true
  let disposed = false

  function publish(next: AvatarSnapshot) {
    if (
      next.avatar === snapshot.avatar &&
      next.source === snapshot.source &&
      next.error === snapshot.error &&
      next.loading === snapshot.loading &&
      next.pending === snapshot.pending
    )
      return

    snapshot = next

    for (const listener of listeners) listener()
  }

  function invalidate(pending = false) {
    cancelDebounce?.()
    cancelDebounce = null
    cancelLoading?.()
    cancelLoading = null
    ready = false

    if (draft) {
      for (const waiter of draft.waiters) waiter.reject(new Error("Avatar draft changed"))

      draft.waiters = []
    }

    publish({ ...snapshot, source: null, error: null, loading: false, pending })
  }

  function select(input: AvatarInput) {
    const normalized = { name: input.name.trim(), role: input.role.trim() }
    const key = JSON.stringify([normalized.name, normalized.role])

    if (draft?.key === key) return false

    invalidate(Boolean(normalized.name && normalized.role))
    draft = null

    if (normalized.name && normalized.role) {
      draft = { input: normalized, key, avatar: null, waiters: [] }
    } else if (!normalized.name && !normalized.role) {
      publish({ avatar: null, source: null, error: null, loading: false, pending: false })
    }

    return true
  }

  async function perform(target: Draft) {
    try {
      const result = await request(target.input)

      if (running && draft === target) {
        target.avatar = result.avatar
        publish({
          avatar: result.avatar,
          source: result.source,
          error: null,
          loading: false,
          pending: false,
        })

        for (const waiter of target.waiters) waiter.resolve(result.avatar)

        target.waiters = []
      }
    } catch (cause) {
      if (running && draft === target) {
        const message = errorMessage(cause, "Could not update avatar. Try again.")

        publish({ avatar: null, source: null, error: message, loading: false, pending: false })

        for (const waiter of target.waiters) waiter.reject(new Error(message))

        target.waiters = []
      }
    } finally {
      if (draft === target) {
        cancelLoading?.()
        cancelLoading = null
      }

      active = null
      drain()
    }
  }

  function drain() {
    if (!running || disposed || composing || active || !ready || !draft) return

    ready = false
    const target = draft

    active = target
    publish({ ...snapshot, source: null, error: null, loading: false, pending: true })
    cancelLoading = clock.schedule(() => {
      if (running && draft === target && active === target) {
        publish({ ...snapshot, loading: true })
      }
    }, 300)
    void perform(target)
  }

  function queue(immediate: boolean) {
    cancelDebounce?.()
    cancelDebounce = null

    if (!running || disposed || composing || !draft || draft.avatar || active === draft) return

    publish({ ...snapshot, pending: true })

    if (immediate) {
      ready = true
      drain()

      return
    }

    ready = false
    cancelDebounce = clock.schedule(() => {
      cancelDebounce = null
      ready = true
      drain()
    }, 500)
  }

  function update(input: AvatarInput, isComposing = false) {
    if (disposed) return

    const changed = select(input)
    const wasComposing = composing

    composing = isComposing

    if (composing) {
      if (!wasComposing) {
        invalidate(Boolean(draft))

        if (draft) draft = { ...draft, avatar: null, waiters: [] }
      }

      cancelDebounce?.()
      cancelDebounce = null
      ready = false
      publish({ ...snapshot, pending: Boolean(draft) })

      return
    }

    if (changed || wasComposing) queue(false)
  }

  function stop() {
    if (!running) return

    running = false
    invalidate()

    if (draft) draft = { ...draft, avatar: null, waiters: [] }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
    update,
    flush(input: AvatarInput): Promise<OrbLook> {
      if (disposed || !running) return Promise.reject(new Error("Avatar preview is stopped"))

      select(input)
      composing = false
      const target = draft

      if (!target) return Promise.reject(new Error("Enter a name and description first"))

      if (target.avatar) return Promise.resolve(target.avatar)

      const promise = new Promise<OrbLook>((resolve, reject) => {
        target.waiters.push({ resolve, reject })
      })

      queue(true)

      return promise
    },
    retry(this: void) {
      if (disposed || !running || !draft) return

      const input = draft.input

      invalidate()
      draft = null
      select(input)
      queue(true)
    },
    start() {
      if (disposed || running) return

      running = true
      queue(false)
    },
    stop,
    dispose() {
      stop()
      disposed = true
      listeners.clear()
    },
  }
}
