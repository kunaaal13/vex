import { type JsonValue, toJsonValue } from "@vex/core/utils/json"

/** Where the `auto-200m-2` HTTP guard lives and how to reach it. */
export interface AutoGuardEndpointOptions {
  url: string
  /** Bearer token sent with each request, when the endpoint wants one. */
  token?: string | undefined
  /** Per-request timeout in milliseconds (default 2500). */
  timeoutMs?: number | undefined
  /** Transport override for tests. */
  fetchFn?: ((url: string, init: RequestInit) => Promise<Response>) | undefined
}

const DEFAULT_TIMEOUT_MS = 2500

/**
 * The HTTP client the permission gate injects as `autoReviewers.endpoint`: posts the documented
 * `{ inputs, text }` body and resolves to the JSON answer. It rejects on a timeout or a non-2xx
 * answer, which the gate records as a failed review; reading the score stays in core.
 */
export function createAutoGuardEndpoint(
  opts: AutoGuardEndpointOptions,
): (prompt: string) => Promise<JsonValue> {
  const fetchFn = opts.fetchFn ?? ((url: string, init: RequestInit) => fetch(url, init))

  return async (prompt) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" }

    if (opts.token) headers.Authorization = `Bearer ${opts.token}`

    const res = await fetchFn(opts.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ inputs: prompt, text: prompt }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })

    if (!res.ok) throw new Error(`auto-200m-2 endpoint returned HTTP ${res.status}`)

    return toJsonValue(await res.json())
  }
}
