import { isPrivateHost } from "@vex/core/utils/private-host"
import { z } from "zod"

/**
 * Hosts a bot's browser may not open: everything `isPrivateHost` refuses, plus the ranges a page
 * has no reason to reach that it allows: multicast and reserved IPv4, the benchmarking block, and
 * IPv6 outside global unicast (2000::/3) or through a 6to4 or Teredo tunnel, which can embed a
 * private IPv4 address.
 */
function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "")

  if (isPrivateHost(host)) return true

  if (host.startsWith("[")) {
    const first = Number.parseInt(host.slice(1).split(":")[0] ?? "", 16) || 0

    return (
      first < 0x2000 ||
      first > 0x3fff ||
      first === 0x2002 ||
      host.startsWith("[2001:0:") ||
      host.startsWith("[2001::")
    )
  }

  const parts = host.split(".").map(Number)

  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false

  const [a = 0, b = 0] = parts

  return a >= 224 || (a === 198 && (b === 18 || b === 19))
}

/** An IPv4 or bracketed IPv6 address needs no DNS query; the literal check already ran. */
function ipLiteral(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")

  if (host.includes(":")) return true

  const parts = host.split(".")

  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

/** Resolves a hostname to its addresses; overridable so URL checks can be tested offline. */
type Resolve = (hostname: string) => Promise<readonly string[]>

const DOH_ENDPOINT = "https://cloudflare-dns.com/dns-query"
/** A DNS answer slower than this fails the check rather than holding the request open. */
const DOH_TIMEOUT_MS = 5_000
/** Only A (1) and AAAA (28) records carry addresses; CNAME records are skipped. */
const DOH_RECORD_TYPE = { A: 1, AAAA: 28 } as const
const DOH_BODY = z.object({
  Answer: z.array(z.object({ type: z.number(), data: z.string() })).default([]),
})

/** Queries Cloudflare's DNS JSON API over fetch, which works in Workers. */
async function dohAddresses(
  hostname: string,
  type: keyof typeof DOH_RECORD_TYPE,
): Promise<string[]> {
  const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(hostname)}&type=${type}`
  const response = await fetch(url, {
    headers: { accept: "application/dns-json" },
    redirect: "manual",
    signal: AbortSignal.timeout(DOH_TIMEOUT_MS),
  })

  if (!response.ok) throw new Error(`DNS ${type} query failed (${response.status})`)

  const parsed = DOH_BODY.safeParse(await response.json())

  if (!parsed.success) throw new Error(`Malformed DNS ${type} response`)

  const recordType = DOH_RECORD_TYPE[type]

  return parsed.data.Answer.filter((answer) => answer.type === recordType).map(
    (answer) => answer.data,
  )
}

const DNS_TTL_MS = 60_000
const DNS_CACHE_MAX = 256

const dnsCache = new Map<string, { at: number; addresses: readonly string[] }>()

/** Caches answers briefly so request interception does not re-query DoH for every subresource. */
const cachedResolve =
  (resolve: Resolve): Resolve =>
  async (hostname) => {
    const hit = dnsCache.get(hostname)

    if (hit && Date.now() - hit.at < DNS_TTL_MS) return hit.addresses

    const addresses = await resolve(hostname)
    const now = Date.now()

    if (dnsCache.size >= DNS_CACHE_MAX) {
      const oldest = dnsCache.keys().next().value

      if (oldest !== undefined) dnsCache.delete(oldest)
    }

    dnsCache.set(hostname, { at: now, addresses })

    return addresses
  }

const resolveHost: Resolve = cachedResolve(async (hostname) => {
  const [a, aaaa] = await Promise.all([dohAddresses(hostname, "A"), dohAddresses(hostname, "AAAA")])

  return [...a, ...aaaa]
})

/** The URL to open, or an error message: http(s) to a public host only. */
export async function checkUrl(
  raw: string,
  resolve: Resolve = resolveHost,
): Promise<{ url: string } | { error: string }> {
  let url: URL

  try {
    url = new URL(raw)
  } catch {
    return { error: "Not a URL. Give a full http or https address." }
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { error: "Only http and https pages can be opened." }
  }

  if (privateHost(url.hostname)) {
    return { error: "Private and local addresses cannot be opened." }
  }

  if (ipLiteral(url.hostname)) return { url: url.href }

  let addresses: readonly string[]

  try {
    addresses = await resolve(url.hostname)
  } catch {
    return { error: "The host could not be resolved." }
  }

  if (addresses.length === 0) return { error: "The host could not be resolved." }

  if (addresses.some((address) => privateHost(address.includes(":") ? `[${address}]` : address))) {
    return { error: "Private and local addresses cannot be opened." }
  }

  return { url: url.href }
}
