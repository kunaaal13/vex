import { isString } from "@kriyabot/shared/guards"

/** Matches the hrefs that get a favicon: absolute http(s) links. */
const EXTERNAL_HTTP = /^https?:\/\//i

/** True for an absolute http(s) URL, the links that open another site. */
export const isExternalHttp = (href: unknown): href is string =>
  isString(href) && EXTERNAL_HTTP.test(href)

/** The URL's hostname, or null when it does not parse. */
export function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname || null
  } catch {
    return null
  }
}

/** Service hosts in front of a vendor's own site: `mcp.zapier.com`, `api.fireflies.ai`. */
const SERVICE_LABELS = new Set(["mcp", "mcp2", "api", "app", "ai"])

/**
 * A service URL's vendor site, for its icon: `https://mcp.api.getguru.com/mcp` →
 * `https://getguru.com`. Service hosts rarely serve a favicon; the vendor's site does.
 */
export function vendorSite(url: string): string {
  const host = hostnameOf(url)

  if (!host) return url

  const labels = host.split(".")

  while (labels.length > 2 && SERVICE_LABELS.has(labels[0] ?? "")) labels.shift()

  return `https://${labels.join(".")}`
}

/** `github.com/owner/repo/pull/12` → `owner/repo#12`; null for anything that is not GitHub. */
function shortGitHub(url: string): string | null {
  let parsed: URL

  try {
    parsed = new URL(url)
  } catch {
    return null
  }

  const host = parsed.hostname.toLowerCase()

  if (host !== "github.com" && host !== "www.github.com") return null

  const [owner, rawRepo, kind, ref] = parsed.pathname.split("/").filter(Boolean)

  if (!owner) return null

  const repo = rawRepo?.replace(/\.git$/, "")

  if (!repo) return owner

  if (!kind) return `${owner}/${repo}`

  const numbered = (kind === "pull" || kind === "issues") && /^\d+$/.test(ref ?? "")

  return numbered ? `${owner}/${repo}#${ref}` : `${owner}/${repo}`
}

/** A link chip's text and whether it points at GitHub. */
export interface LinkChipLabel {
  label: string
  isGitHub: boolean
}

/** How a bare URL reads as a chip: GitHub shortened, anything else without scheme and `www.`. */
export function describeLink(url: string): LinkChipLabel {
  const github = shortGitHub(url)

  if (github) return { label: github, isGitHub: true }

  const label = url
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/$/, "")

  return { label, isGitHub: false }
}

/** True when a link's text is just its URL (a pasted or autolinked URL), so it renders as a chip. */
export function isBareLink(text: string, href: string): boolean {
  return text === href || href === `http://${text}` || href === `https://${text}`
}

/** Favicon load results per host, so a known host renders its icon at once on later renders. */
const faviconStatus = new Map<string, "ok" | "fail">()

const inFlight = new Map<string, Promise<"ok" | "fail">>()

/** The app's favicon URL for a host. */
export const faviconUrl = (host: string) => `/api/site-favicon?domain=${encodeURIComponent(host)}`

/** The cached result for a host, if it has been tried this session. */
export const cachedFavicon = (host: string) => faviconStatus.get(host)

/** Loads a host's favicon once and shares the result with every caller. */
export function probeFavicon(host: string): Promise<"ok" | "fail"> {
  const cached = faviconStatus.get(host)

  if (cached) return Promise.resolve(cached)

  const pending = inFlight.get(host)

  if (pending) return pending

  const probe = new Promise<"ok" | "fail">((resolve) => {
    const image = new Image()

    image.addEventListener("load", () => resolve("ok"))
    image.addEventListener("error", () => resolve("fail"))
    image.src = faviconUrl(host)
  }).then((status) => {
    faviconStatus.set(host, status)
    inFlight.delete(host)

    return status
  })

  inFlight.set(host, probe)

  return probe
}
