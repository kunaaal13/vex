import { parseAuto200m2Response } from "@vex/core/rules/auto-200m-2-prompt"
import { toJsonValue } from "@vex/core/utils/json"

import { GuardError, type GuardRuntime } from "./guard"

/** Options for a guard served over HTTP, such as a local sidecar or a shared GPU host. */
export interface HttpGuardOptions {
  url: string
  token?: string | undefined
  fetchFn?: ((url: string, init: RequestInit) => Promise<Response>) | undefined
}

/**
 * A guard runtime backed by the documented `POST { inputs }` shape. One attempt: retries belong
 * to the caller's deadline, and a slow reviewer must not delay every tool call twice.
 */
export function createHttpGuardRuntime(opts: HttpGuardOptions): GuardRuntime {
  const fetchFn: (url: string, init: RequestInit) => Promise<Response> =
    opts.fetchFn ?? ((url, init) => fetch(url, init))

  return {
    async score(prompt, signal) {
      const headers: Record<string, string> = { "Content-Type": "application/json" }

      if (opts.token) headers.Authorization = `Bearer ${opts.token}`

      const res = await fetchFn(opts.url, {
        method: "POST",
        headers,
        body: JSON.stringify({ inputs: prompt, text: prompt }),
        ...(signal ? { signal } : {}),
      })

      if (!res.ok) throw new GuardError(`auto-guard returned ${res.status}`)

      const parsed = parseAuto200m2Response(toJsonValue(await res.json()))

      if (!parsed) throw new GuardError("Guard response had no usable score")

      return { pDeny: parsed.pDeny }
    },
  }
}
