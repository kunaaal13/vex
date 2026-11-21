import { checkUrl } from "../browser/page-url"

/**
 * One outbound request with a deadline and, when asked, redirects followed by hand: every hop is
 * checked before it is requested, so a public URL cannot redirect into a private network.
 */

/** Checks one hop's URL and returns the URL to request, or throws why it may not be opened. */
export type HopCheck = (url: string, signal: AbortSignal) => Promise<string>

/** How `fetchBounded` sends: `fetch`, or a fake in tests. */
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>

/** The limits of one bounded request. */
export interface FetchBounds {
  /** The whole exchange, body included, ends after this long. */
  timeoutMs: number
  /** Ends the request early, for a caller with its own deadline. */
  signal?: AbortSignal | undefined
  /**
   * Checks every URL, the first included. Without it a redirect is handed back unfollowed, which
   * is what a request carrying a credential needs.
   */
  checkHop?: HopCheck | undefined
  /** Redirects followed at most when `checkHop` is set. */
  maxRedirects?: number
  fetcher?: Fetcher
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

/** The deadline signal for `bounds`, joined with the caller's own. */
export function boundedSignal(bounds: Pick<FetchBounds, "timeoutMs" | "signal">): AbortSignal {
  const timeout = AbortSignal.timeout(bounds.timeoutMs)

  return bounds.signal ? AbortSignal.any([timeout, bounds.signal]) : timeout
}

/**
 * Sends `init` to `url` with `redirect: "manual"` and the deadline as its signal. With `checkHop`,
 * follows up to `maxRedirects` redirects, checking each target first; a 303 continues as a GET.
 * The returned body is unread; read it with `readBoundedText` or `readBoundedBytes`.
 */
export async function fetchBounded(
  url: string,
  init: RequestInit,
  bounds: FetchBounds,
): Promise<Response> {
  const signal = boundedSignal(bounds)
  const send = bounds.fetcher ?? fetch
  const check = bounds.checkHop
  let current = check ? await check(url, signal) : url
  const request: RequestInit = { ...init, redirect: "manual", signal }

  for (let hop = 0; ; hop++) {
    const response = await send(current, request)

    if (!check || !REDIRECTS.has(response.status)) return response

    const location = response.headers.get("location")

    void response.body?.cancel().catch(() => undefined)

    if (!location) throw new Error("The page returned an invalid redirect")

    if (hop >= (bounds.maxRedirects ?? 5)) throw new Error("Too many redirects")

    if (response.status === 303) Object.assign(request, { method: "GET", body: null })

    current = await check(new URL(location, current).href, signal)
  }
}

/** A hop check for the public web: http(s) to a public host, no credentials in the URL. */
export const publicHop: HopCheck = async (rawUrl, signal) => {
  signal.throwIfAborted()

  const checked = await Promise.race([
    checkUrl(rawUrl),
    new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
    ),
  ])

  if ("error" in checked) throw new Error(checked.error)

  const url = new URL(checked.url)

  if (url.username || url.password) throw new Error("URLs with credentials cannot be opened")

  return checked.url
}
