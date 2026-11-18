import { z } from "zod"

/**
 * The one endpoint a user brings themselves: a base URL, a key and a model id. The rule is
 * absolute: that key is sealed beside that URL and later sent to that URL only, with redirects
 * refused, so nothing can move it to another host.
 *
 * The URL is also a fetch destination the Worker will follow, so it has to name somewhere on the
 * open internet: an internal name or a private address is a request into our own network rather
 * than to a provider, and a local server belongs to the runner path, not to the Worker.
 */

/** Hostname endings that name a local or internal network rather than a public host. */
const INTERNAL_SUFFIXES = [
  "localhost",
  "local",
  "localdomain",
  "internal",
  "intranet",
  "corp",
  "lan",
  "home.arpa",
  "private",
]

/** IPv4 ranges that are never a public provider: this host, private, link-local, reserved. */
const PRIVATE_V4: readonly (readonly [number, number])[] = [
  [0, 0], // "this network"
  [10, 10], // private
  [100, 100], // carrier-grade NAT, 100.64/10 (checked below)
  [127, 127], // this host
  [169, 169], // link-local, 169.254/16
  [172, 172], // 172.16/12
  [192, 192], // 192.0.0/24 and 192.168/16
  [198, 198], // 198.18/15 benchmarking
  [203, 203], // documentation
  [224, 239], // multicast
  [240, 255], // reserved
]

function isPrivateIpv4(host: string): boolean {
  const octets = host.split(".").map(Number)

  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet))) return false

  const [a, b] = octets as [number, number, number, number]

  if (a === 100 && b >= 64 && b <= 127) return true

  if (a === 172 && b >= 16 && b <= 31) return true

  if (a === 192 && (b === 0 || b === 168)) return true

  if (a === 198 && (b === 18 || b === 19)) return true

  return PRIVATE_V4.some(([from, to]) => a >= from && a <= to)
}

function isInternalIpv6(host: string): boolean {
  const address = host.replace(/^\[|\]$/g, "").toLowerCase()

  // ::1 and :: are this host; fe80::/10 is link-local; fc00::/7 is unique-local; ff00::/8 is
  // multicast. A mapped or IPv4-embedded form is refused rather than decoded.
  return (
    address === "::" ||
    address === "::1" ||
    address.startsWith("fe") ||
    address.startsWith("fc") ||
    address.startsWith("fd") ||
    address.startsWith("ff") ||
    address.includes("::ffff:") ||
    address.includes(".")
  )
}

/** Whether a host names something on this machine or this network. */
export function isInternalHost(hostname: string): boolean {
  const host = hostname.toLowerCase()

  if (host.startsWith("[")) return isInternalIpv6(host)

  if (/^[\d.]+$/.test(host)) return isPrivateIpv4(host)

  // A single label names no public host; a known suffix names a private network.
  if (!host.includes(".")) return true

  return INTERNAL_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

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

  if (url.protocol === "http:")
    return { ok: false, message: "Use an https URL: a key travels no other way" }

  if (isInternalHost(url.hostname))
    return { ok: false, message: "That address is on a local network, not on the internet" }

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
