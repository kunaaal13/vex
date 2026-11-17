import { RESULT_CHAR_LIMIT } from "@vex/core/connectors/mcp/results"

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

/** GETs a public http(s) URL and returns its text, capped. Throws with a readable message. */
export async function webFetch(rawUrl: string): Promise<string> {
  const url = new URL(rawUrl)

  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error("Only http and https URLs")

  const response = await fetch(url, {
    headers: {
      Accept: "text/html, text/plain, application/json;q=0.9, */*;q=0.5",
      "User-Agent": "Vex",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  })

  if (!response.ok) throw new Error(`The page answered ${response.status}`)

  const type = response.headers.get("content-type") ?? ""

  if (!/text|json|xml|javascript/.test(type))
    throw new Error(`Not a text page (${type || "unknown type"})`)

  const body = await response.text()
  const text = type.includes("html") ? htmlToText(body) : body

  return text.length > RESULT_CHAR_LIMIT
    ? `${text.slice(0, RESULT_CHAR_LIMIT)}\n… [${text.length - RESULT_CHAR_LIMIT} more characters cut]`
    : text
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

  const init = {
    headers: { "User-Agent": "Vex" },
    redirect: "follow",
    signal: AbortSignal.timeout(10_000),
  } satisfies RequestInit

  try {
    let response = await fetch(url, { ...init, method: "HEAD" })

    if (response.status === 405 || response.status === 501) {
      response = await fetch(url, { ...init, method: "GET" })
      await response.body?.cancel()
    }

    return { url: rawUrl, status: response.status, finalUrl: response.url || rawUrl, error: null }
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
