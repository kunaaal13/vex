import { z } from "zod"

/** Cookies kept per site; the newest win. */
const MAX_COOKIES_PER_SITE = 300

/** localStorage keys kept per origin, and characters across them. */
const MAX_STORAGE_KEYS = 200
const MAX_STORAGE_CHARS = 200_000

/**
 * Two-label public suffixes, so `app.example.co.uk` is the site `example.co.uk`. Not the full
 * Public Suffix List: an unlisted one only groups a few more hosts under one site.
 */
const TWO_LABEL_SUFFIXES: ReadonlySet<string> = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "co.in",
  "co.kr",
  "com.br",
  "com.mx",
  "com.cn",
  "com.sg",
  "com.tr",
  "co.za",
  "co.il",
])

/** One saved cookie, as CDP's `Network.getAllCookies` reports it (`expires` -1: a session cookie). */
export const SavedCookie = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  path: z.string(),
  expires: z.number(),
  httpOnly: z.boolean(),
  secure: z.boolean(),
  sameSite: z.enum(["Strict", "Lax", "None"]).optional(),
})

export type SavedCookie = z.infer<typeof SavedCookie>

/** Signed-in state of a browser: its cookies, and localStorage by origin. */
export const BrowserProfile = z.object({
  cookies: z.array(SavedCookie),
  storage: z.record(z.string(), z.record(z.string(), z.string())),
})

export type BrowserProfile = z.infer<typeof BrowserProfile>

/** A profile with nothing in it. */
export const EMPTY_PROFILE: BrowserProfile = { cookies: [], storage: {} }

/** The site (registrable domain) of a host or cookie domain: `.mail.google.com` → `google.com`. */
export function siteOf(host: string): string {
  const clean = host.trim().toLowerCase().replace(/^\.+/, "").replace(/\.$/, "")

  if (/^[\d.]+$/.test(clean) || clean.includes(":")) return clean

  const labels = clean.split(".")
  const lastTwo = labels.slice(-2).join(".")
  const keep = TWO_LABEL_SUFFIXES.has(lastTwo) ? 3 : 2

  return labels.slice(-keep).join(".")
}

/** The site of an http(s) URL, or null for anything else (`about:blank`, `chrome://`). */
export function siteOfUrl(raw: string): string | null {
  try {
    const url = new URL(raw)

    return url.protocol === "http:" || url.protocol === "https:" ? siteOf(url.hostname) : null
  } catch {
    return null
  }
}

function originSite(origin: string): string | null {
  return siteOfUrl(origin)
}

/** The sites a profile holds anything for, sorted. */
export function sitesIn(profile: BrowserProfile): string[] {
  const sites = new Set(profile.cookies.map((cookie) => siteOf(cookie.domain)))

  for (const origin of Object.keys(profile.storage)) {
    const site = originSite(origin)

    if (site) sites.add(site)
  }

  return [...sites].toSorted()
}

/** Only what a profile holds for `sites`. */
export function pickSites(profile: BrowserProfile, sites: ReadonlySet<string>): BrowserProfile {
  const storage = Object.entries(profile.storage).filter(([origin]) => {
    const site = originSite(origin)

    return site !== null && sites.has(site)
  })

  return {
    cookies: profile.cookies.filter((cookie) => sites.has(siteOf(cookie.domain))),
    storage: Object.fromEntries(storage),
  }
}

function cookieKey(cookie: SavedCookie): string {
  return `${cookie.name}\u0000${cookie.domain}\u0000${cookie.path}`
}

/** Profiles laid over each other; for the same cookie or origin key, the later profile wins. */
export function mergeProfiles(...profiles: readonly BrowserProfile[]): BrowserProfile {
  const cookies = new Map<string, SavedCookie>()
  const storage: Record<string, Record<string, string>> = {}

  for (const profile of profiles) {
    for (const cookie of profile.cookies) cookies.set(cookieKey(cookie), cookie)

    for (const [origin, items] of Object.entries(profile.storage)) {
      storage[origin] = { ...storage[origin], ...items }
    }
  }

  return { cookies: [...cookies.values()], storage }
}

function capStorage(items: Record<string, string>): Record<string, string> {
  const kept: [string, string][] = []
  let chars = 0

  for (const [key, value] of Object.entries(items)) {
    chars += key.length + value.length

    if (kept.length >= MAX_STORAGE_KEYS || chars > MAX_STORAGE_CHARS) break

    kept.push([key, value])
  }

  return Object.fromEntries(kept)
}

/**
 * A profile fit to keep: expired cookies dropped (session cookies stay, as a signed-in site
 * expects), at most `MAX_COOKIES_PER_SITE` cookies per site and a bounded localStorage per origin.
 */
export function tidyProfile(profile: BrowserProfile, now: number): BrowserProfile {
  const perSite = new Map<string, number>()

  const cookies = profile.cookies
    .filter((cookie) => cookie.expires < 0 || cookie.expires * 1000 > now)
    .toReversed()
    .filter((cookie) => {
      const site = siteOf(cookie.domain)
      const count = (perSite.get(site) ?? 0) + 1

      perSite.set(site, count)

      return count <= MAX_COOKIES_PER_SITE
    })
    .toReversed()

  const storage = Object.entries(profile.storage).map(
    ([origin, items]) => [origin, capStorage(items)] as const,
  )

  return { cookies, storage: Object.fromEntries(storage) }
}

/**
 * Runs in every page of a new tab (`evaluateOnNewDocument`): puts back the saved localStorage of
 * the page's origin, once per tab (a `sessionStorage` mark), so a site that signs out later is
 * not signed back in on its next page. A string, so this package needs no DOM types.
 */
export function restoreStorageScript(storage: BrowserProfile["storage"]): string {
  return `(() => {
  const saved = ${JSON.stringify(storage)}[location.origin]
  if (!saved) return
  try {
    if (sessionStorage.getItem("__kriyabotRestored")) return
    sessionStorage.setItem("__kriyabotRestored", "1")
    for (const [key, value] of Object.entries(saved)) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
    }
  } catch {}
})()`
}
