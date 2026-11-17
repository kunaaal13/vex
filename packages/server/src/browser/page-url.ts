import { z } from "zod"

/** Hosts a bot's browser may not open: this machine and private networks. */
function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "")

  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host)) return true

  if (host.startsWith("[")) {
    // Keep globally routed IPv6 addresses; mapped IPv4, loopback, link-local and unique-local
    // addresses are outside 2000::/3. 6to4 and teredo can embed private IPv4 addresses.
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

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  )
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
  const response = await fetch(url, { headers: { accept: "application/dns-json" } })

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
