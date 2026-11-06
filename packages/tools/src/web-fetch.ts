import { RESULT_CHAR_LIMIT } from "./mcp-results"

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
      "User-Agent": "Kriyabot",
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
