const SOURCE_HOSTS = {
  google: ["google.com", "google.co.uk", "google.co.in", "google.ca", "google.de"],
  bing: ["bing.com"],
  duckduckgo: ["duckduckgo.com"],
  hacker_news: ["news.ycombinator.com"],
  reddit: ["reddit.com", "redd.it"],
  linkedin: ["linkedin.com", "lnkd.in"],
  x: ["x.com", "twitter.com", "t.co"],
  youtube: ["youtube.com", "youtu.be"],
  discord: ["discord.com", "discord.gg"],
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.com"],
  github: ["github.com"],
  product_hunt: ["producthunt.com"],
  whop: ["whop.com"],
} as const

type KnownSource = keyof typeof SOURCE_HOSTS
type Source = KnownSource | "direct" | "internal" | "other"
type Channel =
  | "direct"
  | "email"
  | "paid"
  | "search"
  | "social"
  | "referral"
  | "campaign"
  | "internal"
type Device = "desktop" | "mobile" | "tablet"

function knownSource(value: string): value is KnownSource {
  return Object.hasOwn(SOURCE_HOSTS, value)
}

function fromReferrer(referrer: string): Source {
  if (!referrer || !URL.canParse(referrer)) return "direct"

  const host = new URL(referrer).hostname

  if (host === "tryvex.cc" || host.endsWith(".tryvex.cc")) return "internal"

  for (const key of Object.keys(SOURCE_HOSTS)) {
    if (!knownSource(key)) continue

    if (SOURCE_HOSTS[key].some((domain) => host === domain || host.endsWith(`.${domain}`))) {
      return key
    }
  }

  return "other"
}

function sourceFromTag(tag: string): Source {
  if (tag === "twitter") return "x"

  if (tag === "hn" || tag === "hackernews") return "hacker_news"

  if (tag === "producthunt") return "product_hunt"

  return knownSource(tag) ? tag : "other"
}

function medium(utm: string | null, source: Source, tagged: boolean): Channel {
  switch (utm?.toLowerCase()) {
    case "email":
    case "newsletter":
      return "email"
    case "cpc":
    case "ppc":
    case "paid":
    case "paid_social":
    case "paid_search":
    case "display":
      return "paid"
    case "organic":
    case "search":
      return "search"
    case "social":
    case "organic_social":
      return "social"
    case "referral":
    case "affiliate":
      return "referral"
  }

  switch (source) {
    case "google":
    case "bing":
    case "duckduckgo":
      return "search"
    case "reddit":
    case "linkedin":
    case "x":
    case "youtube":
    case "discord":
    case "instagram":
    case "facebook":
      return "social"
  }

  if (tagged) return "campaign"

  if (source === "internal" || source === "direct") return source

  return "referral"
}

function device(agent: string): Device {
  if (/ipad|tablet|android(?!.*mobile)/i.test(agent)) return "tablet"

  if (/mobile|iphone|ipod/i.test(agent)) return "mobile"

  return "desktop"
}

/** Reduces campaign tags, referrers and device clues to a fixed set of labels. */
export function siteAttribution(search: string, referrer: string, agent: string) {
  const params = new URLSearchParams(search)
  const tag = params.get("utm_source")?.toLowerCase()
  const utmMedium = params.get("utm_medium")
  const source = tag ? sourceFromTag(tag) : fromReferrer(referrer)

  return {
    source,
    channel: medium(utmMedium, source, Boolean(tag || utmMedium)),
    device: device(agent),
  }
}
