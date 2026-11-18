/**
 * One contract for the `auto-200m-2` permission classifier, so the runner or a server can each
 * host it without changing the permission code.
 */

/** What one review returns. `pDeny` is the model's denial probability in [0, 1]. */
export interface GuardVerdict {
  pDeny: number
}

/** Anything that can score a formatted prompt: HTTP, a native session, or a test double. */
export interface GuardRuntime {
  score(prompt: string, signal?: AbortSignal): Promise<GuardVerdict>
  /** Releases sessions or sockets. Safe to call twice. */
  close?(): Promise<void>
}

/** A guard bound to one runtime, safe to share across turns. */
export interface Guard {
  review(prompt: string, opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<GuardVerdict>
  close(): Promise<void>
}

/** Raised when a guard has no runtime, no weights, or returns an unusable score. */
export class GuardError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause })
    this.name = "GuardError"
  }
}

/** Clamps a model score to a probability and rejects NaN. */
export function clampProbability(value: number): number {
  if (!Number.isFinite(value)) throw new GuardError("Guard returned a non-finite score")

  return Math.min(1, Math.max(0, value))
}

/**
 * Binds a runtime with a per-call deadline. A timeout or a runtime error becomes a `GuardError`,
 * never an approval: every caller treats it as "no signal" and fails closed.
 */
export function createGuard(
  runtime: GuardRuntime | null,
  opts?: { timeoutMs?: number | undefined },
): Guard {
  const defaultTimeout = opts?.timeoutMs ?? 4_000

  return {
    async review(prompt, callOpts) {
      if (!runtime) throw new GuardError("No auto-200m-2 runtime is configured")

      if (callOpts?.signal?.aborted) throw new GuardError("auto-200m-2 review was cancelled")

      const timeoutMs = callOpts?.timeoutMs ?? defaultTimeout
      const controller = new AbortController()
      const onAbort = () => controller.abort()

      callOpts?.signal?.addEventListener("abort", onAbort, { once: true })

      // A deadline, not a hint: a runtime that ignores the signal still loses the race.
      let timer: ReturnType<typeof setTimeout> | undefined
      let timedOut = false
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          controller.abort()
          reject(new GuardError(`auto-200m-2 did not answer within ${timeoutMs} ms`))
        }, timeoutMs)
      })

      try {
        const verdict = await Promise.race([runtime.score(prompt, controller.signal), deadline])

        return { pDeny: clampProbability(verdict.pDeny) }
      } catch (cause) {
        if (timedOut) {
          throw new GuardError(`auto-200m-2 did not answer within ${timeoutMs} ms`, cause)
        }

        throw cause instanceof GuardError
          ? cause
          : new GuardError("auto-200m-2 review failed", cause)
      } finally {
        if (timer) clearTimeout(timer)

        callOpts?.signal?.removeEventListener("abort", onAbort)
      }
    },
    async close() {
      await runtime?.close?.()
    },
  }
}
