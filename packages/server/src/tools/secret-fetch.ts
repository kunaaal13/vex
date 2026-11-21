import { RESULT_CHAR_LIMIT } from "@vex/core/connectors/mcp/results"
import { injectSecret, onOrigin, redactSecret, type SecretFetchCall } from "@vex/core/tools/secrets"
import { cutText } from "@vex/core/utils/cut-text"
import { isError } from "@vex/core/utils/guards"
import type { SecretPlacement } from "@vex/core/vault/schema"

import { BodyTooLarge, readBoundedText } from "../lib/bounded-body"
import { htmlToText } from "./html-text"

/** A stored secret opened for one call: where it may go, how, and its value. */
export interface OpenedSecret {
  name: string
  origin: string
  placement: SecretPlacement
  value: string
}

/** How `secretFetch` sends a request: `fetch`, or a fake in tests. */
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>

/** How long one `secret_fetch` waits for an answer. */
const SECRET_FETCH_TIMEOUT_MS = 20_000

/** The most of an answer `secret_fetch` reads; the model sees far less. */
const SECRET_FETCH_BYTE_LIMIT = 2 * 1024 * 1024

/** Whether a body is JSON, so a POST without a Content-Type says so. */
function looksLikeJson(body: string): boolean {
  try {
    JSON.parse(body)

    return true
  } catch {
    return false
  }
}

/** A response's text as the model reads it: HTML as text, the secret hidden, then capped. */
async function responseText(response: Response, secret: OpenedSecret): Promise<string> {
  const type = response.headers.get("content-type") ?? ""

  if (type && !/text|json|xml|javascript|x-www-form-urlencoded/.test(type)) {
    await response.body?.cancel()

    return `(not text: ${redactSecret(type, secret.value, secret.placement)})`
  }

  let body: string

  try {
    body = await readBoundedText(response, SECRET_FETCH_BYTE_LIMIT)
  } catch (cause) {
    if (cause instanceof BodyTooLarge) return "(the answer is larger than 2 MB, so it was not read)"

    throw cause
  }

  // Redact after HTML decoding, so an entity-encoded copy is hidden too, and before the cut, so a
  // cut never leaves part of the value.
  const text = redactSecret(
    type.includes("html") ? htmlToText(body) : body,
    secret.value,
    secret.placement,
  )

  return cutText(text, RESULT_CHAR_LIMIT)
}

/**
 * `secret_fetch`: sends one request with the secret added, only when the URL is on the secret's
 * origin. Redirects are reported, never followed. Everything returned has the secret redacted;
 * errors never carry the URL, which may hold the secret as a query parameter.
 */
export async function secretFetch(
  call: SecretFetchCall,
  secret: OpenedSecret,
  options: { fetcher?: Fetcher; signal?: AbortSignal } = {},
): Promise<{ ok: boolean; output: string }> {
  const hide = (text: string) => redactSecret(text, secret.value, secret.placement)
  const { fetcher = fetch, signal } = options
  const stoppedAfterStart = {
    ok: false,
    output:
      "Stop was requested after the request started. Its outcome could not be confirmed; it was not repeated.",
  }

  if (signal?.aborted)
    return { ok: false, output: "This turn stopped before the request was sent." }

  if (!onOrigin(call.url, secret.origin)) {
    return {
      ok: false,
      output: hide(
        `The secret ${secret.name} is only sent to ${secret.origin}. Use a URL on that origin; nothing was sent.`,
      ),
    }
  }

  const headers: Record<string, string> = { Accept: "application/json, text/*;q=0.9, */*;q=0.5" }

  for (const [name, value] of Object.entries(call.headers)) headers[name] = value

  const hasType = Object.keys(headers).some((name) => name.toLowerCase() === "content-type")

  if (call.body !== null && !hasType && looksLikeJson(call.body)) {
    headers["Content-Type"] = "application/json"
  }

  headers["User-Agent"] = "Vex"

  const request = injectSecret({ url: call.url, headers }, secret.placement, secret.value)

  const deadline = AbortSignal.timeout(SECRET_FETCH_TIMEOUT_MS)
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
  let received = false

  try {
    const response = await fetcher(request.url, {
      method: call.method,
      headers: request.headers,
      body: call.body,
      redirect: "manual",
      signal: requestSignal,
    })

    received = true

    if (signal?.aborted) {
      void response.body?.cancel().catch(() => undefined)

      return stoppedAfterStart
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()

      if (signal?.aborted) return stoppedAfterStart

      const location = redactSecret(
        response.headers.get("location") ?? "(no location)",
        secret.value,
        secret.placement,
      )

      return {
        ok: false,
        output: hide(
          `HTTP ${response.status}: redirected to ${location}. Not followed; call that URL yourself if it is on ${secret.origin}.`,
        ),
      }
    }

    const body = await responseText(response, secret)

    if (signal?.aborted) return stoppedAfterStart

    return { ok: response.ok, output: hide(`HTTP ${response.status}\n\n${body}`) }
  } catch (cause) {
    if (signal?.aborted) return stoppedAfterStart

    const timedOut = isError(cause) && cause.name === "TimeoutError"

    return {
      ok: false,
      output: hide(
        timedOut
          ? "No answer in 20 s"
          : received
            ? "Could not read the response"
            : "Could not connect",
      ),
    }
  }
}
