/**
 * Whether a hostname names this machine, a private network or a metadata service rather than a
 * host on the open internet. One answer for every gate that refuses a request into our own
 * network: the permission classifier, the custom-provider URL check and the browser. Pure.
 */

/** Names that are this machine or a cloud metadata service, whatever network they sit on. */
const PRIVATE_NAMES = new Set(["localhost", "metadata", "metadata.google.internal"])

/** Name endings that only resolve inside a machine or a private network. */
const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal"]

/** The four octets of a dotted-decimal IPv4 address, or null for anything else. */
function ipv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split(".")

  if (parts.length !== 4) return null

  const octets: number[] = []

  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return null

    const octet = Number(part)

    if (octet > 255) return null

    octets.push(octet)
  }

  const [a = 0, b = 0, c = 0, d = 0] = octets

  return [a, b, c, d]
}

/**
 * Whether a dotted-decimal IPv4 address is this network, loopback, private, carrier-grade NAT,
 * link-local (the metadata service), or the IETF protocol block. Pure.
 */
export function isPrivateIpv4(host: string): boolean {
  const octets = ipv4Octets(host)

  if (!octets) return false

  return privateOctets(octets)
}

function privateOctets([a, b, c]: readonly [number, number, number, number]): boolean {
  if (a === 0 || a === 10 || a === 127) return true

  if (a === 100 && b >= 64 && b <= 127) return true

  if (a === 169 && b === 254) return true

  if (a === 172 && b >= 16 && b <= 31) return true

  if (a === 192 && b === 168) return true

  return a === 192 && b === 0 && c === 0
}

/** The 16-bit groups of one side of an IPv6 `::`, a dotted IPv4 tail counting as two. */
function ipv6Half(text: string): number[] | null {
  if (!text) return []

  const groups: number[] = []
  const parts = text.split(":")

  for (const [index, part] of parts.entries()) {
    const embedded = index === parts.length - 1 ? ipv4Octets(part) : null

    if (embedded) {
      groups.push((embedded[0] << 8) | embedded[1], (embedded[2] << 8) | embedded[3])
      continue
    }

    if (!/^[0-9a-f]{1,4}$/iu.test(part)) return null

    groups.push(Number.parseInt(part, 16))
  }

  return groups
}

/** The eight 16-bit groups of an IPv6 literal (brackets and zone removed), or null when malformed. */
function ipv6Groups(literal: string): number[] | null {
  const address = literal.replace(/%.*$/u, "")
  const halves = address.split("::")

  if (halves.length > 2) return null

  const head = ipv6Half(halves[0] ?? "")
  const tail = halves.length === 2 ? ipv6Half(halves[1] ?? "") : []

  if (!head || !tail) return null

  if (halves.length === 1) return head.length === 8 ? head : null

  const missing = 8 - head.length - tail.length

  if (missing < 1) return null

  return [...head, ...Array.from({ length: missing }, () => 0), ...tail]
}

/**
 * Whether an IPv6 literal is unspecified, loopback, link-local, unique-local, or carries a private
 * IPv4 address (mapped `::ffff:a.b.c.d`, the old compatible `::a.b.c.d`, or NAT64). Pure.
 */
export function isPrivateIpv6(host: string): boolean {
  const literal = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
  const groups = ipv6Groups(literal.toLowerCase())

  if (!groups) return false

  const [first = 0] = groups

  // fe80::/10 link-local and fc00::/7 unique-local.
  if ((first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00) return true

  const high = groups.slice(0, 6)
  const v4: [number, number, number, number] = [
    (groups[6] ?? 0) >> 8,
    (groups[6] ?? 0) & 0xff,
    (groups[7] ?? 0) >> 8,
    (groups[7] ?? 0) & 0xff,
  ]

  // ::/96 holds `::`, `::1` and every IPv4-compatible address, none of them a public host.
  if (high.every((group) => group === 0)) return true

  const mapped = high.slice(0, 5).every((group) => group === 0) && high[5] === 0xffff
  const nat64 =
    groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)

  return (mapped || nat64) && privateOctets(v4)
}

/**
 * Whether a URL hostname names this machine, a private network or a metadata service: loopback and
 * private addresses in either IP family, `localhost`, and `.local`, `.localhost` and `.internal`
 * names. A trailing dot and brackets are read the way a resolver reads them. An empty hostname (a
 * `mailto:` or `urn:` URL) names no host, so it is not private. Pure.
 */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/u, "")

  if (!host) return false

  if (host.startsWith("[") || host.includes(":")) return isPrivateIpv6(host)

  if (isPrivateIpv4(host)) return true

  if (PRIVATE_NAMES.has(host)) return true

  return PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
}
