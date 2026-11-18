import { z } from "zod"

/**
 * The one endpoint a user brings themselves: a base URL, a key and a model id. The rule is
 * absolute: that key is sealed beside that URL and later sent to that URL only, with redirects
 * refused, so nothing can move it to another host.
 */

/** Addresses that never leave this machine, so plain http is allowed for them. */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"])

export type BaseUrlCheck = { ok: true; value: string } | { ok: false; message: string }

/**
 * Validates and normalizes a custom base URL: https, or http on loopback. Pure. A trailing slash
 * is dropped so a path joins it as written; userinfo, query and fragment are refused because a key
 * sits beside this value and none of them belong in a request root.
 */
export function parseCustomBaseUrl(raw: string): BaseUrlCheck {
  const trimmed = raw.trim()

  if (!trimmed) return { ok: false, message: "Enter the endpoint's base URL" }

  let url: URL

  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, message: "That is not a URL" }
  }

  if (url.protocol !== "https:" && url.protocol !== "http:")
    return { ok: false, message: "Use an https URL" }

  if (url.username || url.password)
    return { ok: false, message: "Leave credentials out of the URL" }

  if (url.search || url.hash)
    return { ok: false, message: "Leave the query and fragment off the base URL" }

  const loopback = LOOPBACK.has(url.hostname.toLowerCase())

  if (url.protocol === "http:" && !loopback)
    return { ok: false, message: "Plain http is allowed only for a local address" }

  const path = url.pathname.replace(/\/+$/, "")

  return { ok: true, value: `${url.protocol}//${url.host}${path}` }
}

/** A base URL that already passed `parseCustomBaseUrl`. */
export const CustomBaseUrl = z
  .string()
  .trim()
  .max(500)
  .transform((raw, ctx) => {
    const check = parseCustomBaseUrl(raw)

    if (!check.ok) {
      ctx.addIssue({ code: "custom", message: check.message })

      return z.NEVER
    }

    return check.value
  })

export const CustomProviderInput = z.object({
  baseUrl: CustomBaseUrl,
  model: z.string().trim().min(1).max(200),
  key: z.string().trim().min(8).max(20_000),
})

export type CustomProviderInput = z.infer<typeof CustomProviderInput>

/** What the browser may know about the stored endpoint: never the key itself. */
export const CustomProviderSummary = z.object({
  baseUrl: z.string(),
  model: z.string(),
  last4: z.string(),
  addedAt: z.int(),
})

export type CustomProviderSummary = z.infer<typeof CustomProviderSummary>
