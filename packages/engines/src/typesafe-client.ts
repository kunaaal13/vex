import type { z } from "zod"

/** The three question shapes TypeSafe Jev accepts. */
export type TypeSafeQuestion =
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "noul"; instructions: string; criteria?: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] }

export type TypeSafeErrorCode = "http" | "network" | "timeout" | "validation" | "bad-key"

/** A failed TypeSafe request: what went wrong, and whether another attempt can help. */
export class TypeSafeError extends Error {
  readonly status?: number
  readonly code: TypeSafeErrorCode
  readonly retryable: boolean
  readonly detail: string
  override readonly cause?: unknown

  constructor(args: {
    code: TypeSafeErrorCode
    detail: string
    retryable: boolean
    status?: number
    cause?: unknown
  }) {
    const where = args.status === undefined ? args.code : `${args.code} ${args.status}`

    super(`TypeSafe ${where}: ${args.detail}`, { cause: args.cause })
    this.name = "TypeSafeError"
    this.code = args.code
    this.retryable = args.retryable
    this.detail = args.detail
    this.cause = args.cause

    if (args.status !== undefined) this.status = args.status
  }
}

export interface SystemOneOptions<T> {
  apiKey: string
  state: string | Record<string, unknown> | unknown[]
  questions: Record<string, TypeSafeQuestion>
  schema: z.ZodType<T>
  /** Overall deadline for the whole call in ms, including retry sleeps. Defaults to 8000. */
  budgetMs?: number
  /** Per-attempt timeout in ms. Defaults to 5000. */
  timeoutMs?: number
  /** Backoff scheduler; called with the delay and the caller's signal. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  signal?: AbortSignal
  log?: (line: string) => void
}

const ENDPOINT = "https://api.typesafe.ai/v1/systemone"
const MODEL = "jev-latest"
const MAX_ATTEMPTS = 3
const TIMEOUT_MS = 5000
const BASE_DELAY_MS = 250
const MAX_WAIT_MS = 2000
const RETRY_AFTER_CEILING_MS = 30000
const DEFAULT_BUDGET_MS = 8000
const DETAIL_MAX = 300

function abortReason(signal: AbortSignal): unknown {
  return (
    signal.reason ?? Object.assign(new Error("The operation was aborted"), { name: "AbortError" })
  )
}

/** Classify a caught error for the fetch or body-read paths; `timedOut` marks our deadline. */
function classifyAttemptError(
  error: unknown,
  timedOut: boolean,
  timeoutMs: number,
  callerAborted: boolean,
): TypeSafeError {
  if (isAbortError(error) && callerAborted) {
    return new TypeSafeError({
      code: "network",
      retryable: false,
      detail: "request aborted by caller",
      cause: error,
    })
  }

  const aborted = isAbortError(error)
  const code: TypeSafeErrorCode = aborted ? "timeout" : "network"
  const detail = aborted
    ? timedOut
      ? `request timed out after ${timeoutMs}ms`
      : "request aborted"
    : error instanceof Error
      ? error.message
      : String(error)

  return new TypeSafeError({ code, detail, retryable: true, cause: error })
}

/** AbortSignal-aware sleep: settles on timeout, rejects as soon as the signal aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal))

      return
    }

    const onAbort = () => {
      clearTimeout(timer)
      reject(abortReason(signal!))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)

    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/** Race a settled promise against an abort, so a stalled body cannot outlive the deadline. */
function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal))

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal))

    signal.addEventListener("abort", onAbort, { once: true })

    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599)
}

function isAbortError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return true

  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  )
}

/** Numeric seconds or an HTTP-date, in milliseconds; null when absent or unreadable. */
function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null

  const value = header.trim()

  if (!value) return null

  const seconds = Number(value)

  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000

  const date = Date.parse(value)

  if (Number.isFinite(date)) return Math.max(0, date - now)

  return null
}

/**
 * Exponential backoff plus small jitter, honoring Retry-After when the server sent one.
 * A parsed Retry-After is never shortened to MAX_WAIT_MS; only the computed backoff is.
 */
function delayMs(attempt: number, retryAfter: string | null): number {
  const jitter = Math.random() * 50
  const parsed = retryAfterMs(retryAfter, Date.now())

  if (parsed !== null) return Math.min(parsed + jitter, RETRY_AFTER_CEILING_MS)

  return Math.min(BASE_DELAY_MS * 2 ** (attempt - 1) + jitter, MAX_WAIT_MS)
}

/** Only the last four characters, and never for keys too short to redact safely. */
function keyMarker(apiKey: string): string {
  // Strip line breaks first so a key with embedded CRLF cannot forge extra log lines.
  const clean = apiKey.replace(/[\r\n]/g, "")

  return clean.length > 4 ? `****${clean.slice(-4)}` : "****"
}

/**
 * Ask Jev one batch of questions and validate its answers. Retries transient failures,
 * validates the answers with the caller's schema, and returns the answers object only.
 */
export async function systemOne<T>(opts: SystemOneOptions<T>): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  const doSleep = opts.sleep ?? sleep
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS)
  const names = Object.keys(opts.questions)

  opts.log?.(
    `typesafe systemone questions=[${names.join(",")}] model=${MODEL} key=${keyMarker(opts.apiKey)}`,
  )

  const body = JSON.stringify({ model: MODEL, state: opts.state, questions: opts.questions })
  const headers = {
    Authorization: `Bearer ${opts.apiKey}`,
    "Content-Type": "application/json",
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (opts.signal?.aborted) {
      throw new TypeSafeError({
        code: "network",
        retryable: false,
        detail: "request aborted by caller",
      })
    }

    // One deadline per attempt, capped by both the normal per-attempt timeout and whatever
    // is left of the overall budget, so stalled retries cannot push the call past its budget.
    // The timer stays live until the body is read and parsed: the finally below clears it.
    const attemptTimeoutMs = Math.min(timeoutMs, Math.max(1, deadline - Date.now()))
    const timeout = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      timeout.abort()
    }, attemptTimeoutMs)
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout.signal]) : timeout.signal

    let retryDelay: number | null = null
    let retryError: TypeSafeError | null = null

    try {
      let response: Response | undefined

      try {
        response = await withAbort(
          fetch(ENDPOINT, { method: "POST", headers, body, signal }),
          signal,
        )
      } catch (error) {
        const failure = classifyAttemptError(
          error,
          timedOut,
          attemptTimeoutMs,
          opts.signal?.aborted === true,
        )

        if (!failure.retryable) throw failure

        if (attempt < MAX_ATTEMPTS) {
          retryDelay = delayMs(attempt, null)
          retryError = failure
          opts.log?.(
            `typesafe retry attempt=${attempt + 1}/${MAX_ATTEMPTS} status=${failure.code} delay=${retryDelay}ms`,
          )
        } else {
          throw failure
        }
      }

      if (retryDelay === null && response) {
        if (!response.ok) {
          // Read the body exactly once. An unreadable error body stays status-only.
          let snippet = ""

          try {
            snippet = truncate(await withAbort(response.text(), signal), DETAIL_MAX)
          } catch {
            // Ignore body-read failures; the status still yields a useful error.
          }

          const status = response.status
          const code: TypeSafeErrorCode = status === 401 ? "bad-key" : "http"
          const retryable = isRetryableStatus(status)
          const error = new TypeSafeError({
            code,
            status,
            retryable,
            detail: snippet === "" ? `HTTP ${status}` : `HTTP ${status} ${snippet}`,
          })

          if (retryable && attempt < MAX_ATTEMPTS) {
            retryDelay = delayMs(attempt, response.headers.get("retry-after"))
            retryError = error
            opts.log?.(
              `typesafe retry attempt=${attempt + 1}/${MAX_ATTEMPTS} status=${status} delay=${retryDelay}ms`,
            )
          } else {
            throw error
          }
        } else {
          // Read the body exactly once. A stalled or failed read is a retryable network
          // failure, now bounded by the same per-attempt deadline.
          let text = ""

          try {
            text = await withAbort(response.text(), signal)
          } catch (error) {
            const failure = classifyAttemptError(
              error,
              timedOut,
              attemptTimeoutMs,
              opts.signal?.aborted === true,
            )

            if (!failure.retryable) throw failure

            if (attempt < MAX_ATTEMPTS) {
              retryDelay = delayMs(attempt, null)
              retryError = failure
              opts.log?.(
                `typesafe retry attempt=${attempt + 1}/${MAX_ATTEMPTS} status=${failure.code} delay=${retryDelay}ms`,
              )
            } else {
              throw failure
            }
          }

          if (retryDelay === null) {
            let raw: unknown

            try {
              raw = JSON.parse(text) as unknown
            } catch {
              throw new TypeSafeError({
                code: "validation",
                retryable: false,
                detail: `response was not valid JSON: ${truncate(text, DETAIL_MAX)}`,
              })
            }

            const answers = (raw as { answers?: unknown } | null | undefined)?.answers
            const parsed = opts.schema.safeParse(answers)

            if (!parsed.success) {
              const paths = parsed.error.issues
                .map((issue) =>
                  issue.path.length === 0
                    ? "<root>"
                    : issue.path.map((part) => String(part)).join("."),
                )
                .join(", ")

              throw new TypeSafeError({
                code: "validation",
                retryable: false,
                detail: `invalid answers at [${paths}]: ${truncate(safeStringify(answers), DETAIL_MAX)}`,
              })
            }

            return parsed.data
          }
        }
      }
    } finally {
      clearTimeout(timer)
    }

    if (retryDelay !== null) {
      // Do not start a retry whose sleep would outlive the overall budget. Throw the
      // current failure so the caller can fall back instead of blocking on a long wait.
      const remaining = deadline - Date.now()

      if (retryDelay > remaining) {
        throw (
          retryError ??
          new TypeSafeError({
            code: "timeout",
            retryable: true,
            detail: `budget of ${opts.budgetMs ?? DEFAULT_BUDGET_MS}ms exhausted`,
          })
        )
      }

      try {
        await doSleep(retryDelay, opts.signal)
      } catch (error) {
        throw new TypeSafeError({
          code: "network",
          retryable: false,
          detail: "request aborted by caller",
          cause: error,
        })
      }
    }
  }

  // The loop either returns or throws on its last attempt; this satisfies control flow.
  throw new TypeSafeError({ code: "http", retryable: false, detail: "no response" })
}
