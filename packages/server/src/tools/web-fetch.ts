import { RESULT_CHAR_LIMIT } from "@vex/core/connectors/mcp/results"
import { z } from "zod"

import { checkUrl } from "../browser/page-url"
import type { PlatformWebRequest } from "../usage/platform-web"

/** HTML → readable text: drops scripts, styles and tags, keeps line structure. Crude but dependency-free. Pure. */
export function htmlToText(html: string): string {
  return html
    .replaceAll(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, "")
    .replaceAll(/<\/(p|div|li|h[1-6]|tr|br|section|article)>|<br\s*\/?>/gi, "\n")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll(/&nbsp;/g, " ")
    .replaceAll(/&amp;/g, "&")
    .replaceAll(/&lt;/g, "<")
    .replaceAll(/&gt;/g, ">")
    .replaceAll(/&quot;/g, '"')
    .replaceAll(/[ \t]+/g, " ")
    .replaceAll(/\n\s*\n+/g, "\n\n")
    .trim()
}

/** Optional server-side web provider keys. */
export interface WebKeys {
  tinyfish?: string | undefined
  exa?: string | undefined
  signal?: AbortSignal | undefined
  reserve?: (request: PlatformWebRequest) => Promise<boolean>
}

const SearchResponse = z.object({
  results: z.array(
    z.object({
      title: z.string().nullish(),
      url: z.string(),
      snippet: z.string().nullish(),
      highlights: z.array(z.string()).optional(),
    }),
  ),
})
const FetchResponse = z.object({
  results: z.array(
    z.object({
      text: z.string().nullish(),
      url: z.string().optional(),
      final_url: z.string().optional(),
    }),
  ),
  errors: z.array(z.object({ error: z.string() })).optional(),
})

function cap(text: string): string {
  return text.length > RESULT_CHAR_LIMIT
    ? `${text.slice(0, RESULT_CHAR_LIMIT)}\n… [${text.length - RESULT_CHAR_LIMIT} more characters cut]`
    : text
}

async function provider(
  url: string,
  key: string,
  signal: AbortSignal,
  body?: string,
): Promise<Response> {
  let response: Response

  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: { "X-API-Key": key, "Content-Type": "application/json" },
      body: body ?? null,
      redirect: "manual",
      signal,
    })
  } catch {
    throw new Error("Web provider request failed")
  }

  if (!response.ok) throw new Error(`Web provider answered ${response.status}`)

  return response
}

function formatSearch(results: z.infer<typeof SearchResponse>["results"]): string {
  if (results.length === 0) return "No results matched the query."

  return cap(
    results
      .map((result) =>
        [result.title ?? "", result.url, result.snippet ?? result.highlights?.join(" ") ?? ""].join(
          "\n",
        ),
      )
      .join("\n\n"),
  )
}

async function parseProvider<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  try {
    const parsed = schema.safeParse(await response.json())

    if (parsed.success) return parsed.data
  } catch {
    // The provider did not return readable JSON.
  }

  throw new Error("Web provider returned an invalid response")
}

async function allowed(keys: WebKeys, request: PlatformWebRequest, signal: AbortSignal) {
  signal.throwIfAborted()

  return keys.reserve ? keys.reserve(request) : true
}

function deadline(keys: WebKeys): AbortSignal {
  const timeout = AbortSignal.timeout(20_000)

  return keys.signal ? AbortSignal.any([timeout, keys.signal]) : timeout
}

function primaryDeadline(signal: AbortSignal): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(8_000)])
}

/** Search domain restrictions shared by both providers. */
export interface WebSearchFilters {
  includeDomains: string[]
  excludeDomains: string[]
}

/** Searches the web with TinyFish first and Exa if it fails. */
export async function webSearch(
  query: string,
  keys: WebKeys,
  filters: WebSearchFilters,
): Promise<string> {
  const signal = deadline(keys)

  if (keys.tinyfish && (await allowed(keys, "tinyfish-search", signal))) {
    try {
      const url = new URL("https://api.search.tinyfish.ai")

      url.searchParams.set("query", query)

      if (filters.includeDomains.length)
        url.searchParams.set("include_domains", filters.includeDomains.join(","))

      if (filters.excludeDomains.length)
        url.searchParams.set("exclude_domains", filters.excludeDomains.join(","))

      const response = await provider(url.href, keys.tinyfish, primaryDeadline(signal))
      const result = await parseProvider(response, SearchResponse)

      return formatSearch(result.results)
    } catch (cause) {
      signal.throwIfAborted()

      if (!keys.exa) throw cause
    }
  }

  if (keys.exa && (await allowed(keys, "exa-search", signal))) {
    const response = await provider(
      "https://api.exa.ai/search",
      keys.exa,
      signal,
      JSON.stringify({
        query,
        type: "auto",
        numResults: 10,
        contents: { highlights: true },
        includeDomains: filters.includeDomains,
        excludeDomains: filters.excludeDomains,
      }),
    )
    const result = await parseProvider(response, SearchResponse)

    return formatSearch(result.results)
  }

  throw new Error(
    keys.tinyfish || keys.exa
      ? "Web search has reached its usage limit. Try again later."
      : "Web search is unavailable",
  )
}

async function checkedUrl(rawUrl: string, signal: AbortSignal): Promise<string> {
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

/** Fetches a public page through configured providers, then directly if needed. */
export async function webFetch(rawUrl: string, keys: WebKeys = {}): Promise<string> {
  const signal = deadline(keys)
  const url = await checkedUrl(rawUrl, signal)

  for (const entry of [
    {
      key: keys.tinyfish,
      request: "tinyfish-fetch" as const,
      endpoint: "https://api.fetch.tinyfish.ai",
      body: { urls: [url], format: "markdown" },
    },
    {
      key: keys.exa,
      request: "exa-fetch" as const,
      endpoint: "https://api.exa.ai/contents",
      body: { urls: [url], text: { maxCharacters: RESULT_CHAR_LIMIT } },
    },
  ]) {
    if (!entry.key || !(await allowed(keys, entry.request, signal))) continue

    try {
      const timeout = entry.request === "tinyfish-fetch" ? primaryDeadline(signal) : signal
      const response = await provider(
        entry.endpoint,
        entry.key,
        timeout,
        JSON.stringify(entry.body),
      )
      const parsed = await parseProvider(response, FetchResponse)
      const text = parsed.results[0]?.text

      if (text)
        return cap(`${parsed.results[0]?.final_url ?? parsed.results[0]?.url ?? url}\n\n${text}`)

      if (parsed.errors?.length) continue

      throw new Error("Web provider returned no page text")
    } catch {
      signal.throwIfAborted()
    }
  }

  return directFetch(url, signal)
}

async function directFetch(rawUrl: string, signal: AbortSignal): Promise<string> {
  let url = rawUrl
  let response: Response | null = null

  for (let redirects = 0; redirects <= 5; redirects++) {
    if (redirects > 0) {
      url = await checkedUrl(url, signal)
    }

    response = await fetch(url, {
      headers: {
        Accept: "text/html, text/plain, application/json;q=0.9, */*;q=0.5",
        "User-Agent": "Vex",
      },
      redirect: "manual",
      signal,
    })

    if (response.status < 300 || response.status >= 400) break

    const location = response.headers.get("location")

    if (!location) throw new Error("The page returned an invalid redirect")

    url = new URL(location, url).href
    response = null
  }

  if (!response) throw new Error("Too many redirects")

  if (!response.ok) throw new Error(`The page answered ${response.status}`)

  const type = response.headers.get("content-type") ?? ""

  if (!/text|json|xml|javascript/.test(type))
    throw new Error(`Not a text page (${type || "unknown type"})`)

  const body = await response.text()
  const text = type.includes("html") ? htmlToText(body) : body

  return cap(text)
}

/** URLs one `url_check` call reads at most. */
export const URL_CHECK_LIMIT = 50

/** Requests open at once; Workers queue beyond six connections anyway. */
const URL_CHECK_PARALLEL = 6

/** One URL's answer: its status and final address after redirects, or why it failed. */
export interface UrlCheck {
  url: string
  status: number | null
  finalUrl: string | null
  error: string | null
}

/** HEAD first; servers that refuse HEAD get a GET whose body is never read. */
async function checkOne(rawUrl: string): Promise<UrlCheck> {
  let url: URL

  try {
    url = new URL(rawUrl)
  } catch {
    return { url: rawUrl, status: null, finalUrl: null, error: "not a valid URL" }
  }

  if (url.protocol !== "https:" && url.protocol !== "http:")
    return { url: rawUrl, status: null, finalUrl: null, error: "only http and https URLs" }

  try {
    const signal = AbortSignal.timeout(10_000)
    let current = url.href
    let method = "HEAD"

    for (let redirects = 0; redirects <= 5; redirects++) {
      current = await checkedUrl(current, signal)
      const response = await fetch(current, {
        method,
        headers: { "User-Agent": "Vex" },
        redirect: "manual",
        signal,
      })

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location")

        await response.body?.cancel()

        if (!location) throw new Error("Invalid redirect")

        current = new URL(location, current).href
        continue
      }

      if (method === "HEAD" && (response.status === 405 || response.status === 501)) {
        await response.body?.cancel()
        method = "GET"
        redirects--
        continue
      }

      await response.body?.cancel()

      return { url: rawUrl, status: response.status, finalUrl: current, error: null }
    }

    throw new Error("Too many redirects")
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError"

    return {
      url: rawUrl,
      status: null,
      finalUrl: null,
      error: timedOut ? "no answer in 10 s" : "could not connect",
    }
  }
}

/** Checks up to `URL_CHECK_LIMIT` URLs, six at a time, in the order given. */
export async function checkUrls(urls: readonly string[]): Promise<UrlCheck[]> {
  const list = urls.slice(0, URL_CHECK_LIMIT)
  const results: UrlCheck[] = Array.from({ length: list.length })
  let next = 0

  async function worker(): Promise<void> {
    while (next < list.length) {
      const index = next++

      results[index] = await checkOne(list[index] ?? "")
    }
  }

  await Promise.all(Array.from({ length: Math.min(URL_CHECK_PARALLEL, list.length) }, worker))

  return results
}

/** One line per URL: status, then where it ended up when it moved. Pure. */
export function formatUrlChecks(checks: readonly UrlCheck[]): string {
  return checks
    .map((check) => {
      if (check.error) return `${check.url}: failed (${check.error})`

      const moved = check.finalUrl && check.finalUrl !== check.url ? ` -> ${check.finalUrl}` : ""

      return `${check.url}: ${check.status}${moved}`
    })
    .join("\n")
}
