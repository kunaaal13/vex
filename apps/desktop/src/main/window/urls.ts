/** Vex's address when nothing else names one: the local dev server. */
export const DEV_APP_URL = "http://localhost:3000"

/** The page's own scheme and host: `app://vex`, served by the main process. */
export const PAGE_SCHEME = "app"
export const PAGE_HOST = "vex"
export const PAGE_ORIGIN = `${PAGE_SCHEME}://${PAGE_HOST}`

/**
 * The page origin this app used before it was renamed. Still served, so a document can be opened
 * there to carry its localStorage over (see `origin-storage.ts`); nothing loads it otherwise.
 */
export const LEGACY_PAGE_HOST = "kriyabot"
export const LEGACY_PAGE_ORIGIN = `${PAGE_SCHEME}://${LEGACY_PAGE_HOST}`

/** Every host the page is served at: the current one, and the pre-rename one for the migration. */
export const PAGE_HOSTS = [PAGE_HOST, LEGACY_PAGE_HOST] as const

/** Whether `host` is one the page is served at (the current one, or the pre-rename one). */
export function isPageHost(host: string): boolean {
  return PAGE_HOSTS.some((known) => known === host)
}

/** Requests under this path go to Vex's API (with the session); the rest is the page. */
export const API_PATH = "/api/"

/**
 * Vex's API origin, from `--url <origin>`, `KRIYABOT_URL`, or the URL baked in at build time, in
 * that order. Always an origin, with no path or trailing slash.
 */
export function resolveAppUrl(input: {
  argv: readonly string[]
  env: string | undefined
  baked: string | undefined
}): string {
  const index = input.argv.indexOf("--url")
  const fromArgs = index === -1 ? undefined : input.argv[index + 1]
  const raw = fromArgs ?? input.env ?? input.baked ?? DEV_APP_URL

  return new URL(raw).origin
}

/**
 * Whether `url` is one of the app's own pages (`app://vex/…`). Compared by scheme and host:
 * Node's URL gives a non-web scheme the origin `"null"`.
 */
export function isPageUrl(url: string): boolean {
  if (!URL.canParse(url)) return false

  const parsed = new URL(url)

  return parsed.protocol === `${PAGE_SCHEME}:` && parsed.host === PAGE_HOST
}

/** Whether `url` may go to the system browser: only web links, never `file:` or app schemes. */
export function isSafeExternalUrl(url: string): boolean {
  if (!URL.canParse(url)) return false

  const { protocol } = new URL(url)

  return protocol === "https:" || protocol === "http:" || protocol === "mailto:"
}

/** The app's own link scheme, registered with the OS: `vex://…`. */
export const LINK_SCHEME = "vex"

/**
 * The scheme this app used before it was renamed. Still answered: invite links, MCP sign-in
 * callbacks and Google sign-in returns were sent as `kriyabot://` and are sitting in inboxes.
 */
export const LEGACY_LINK_SCHEME = "kriyabot"

/** Every scheme the app answers, new one first. */
export const LINK_SCHEMES = [LINK_SCHEME, LEGACY_LINK_SCHEME] as const

/** Whether `link` uses one of the app's own schemes. */
export function isAppLink(link: string): boolean {
  return LINK_SCHEMES.some((scheme) => link.startsWith(`${scheme}://`))
}

/**
 * The page a `vex://` or `kriyabot://` link opens, or null for a link the app does not know:
 * `vex://invite/<code>` opens sign-up with the code filled in, and `vex://settings/mcp` (after an
 * MCP server sign-in) opens Settings → Connectors, and `vex://signed-in?token=…` (after Google
 * sign-in in the browser) opens sign-in to finish.
 */
export function deepLinkPath(link: string): string | null {
  if (!URL.canParse(link)) return null

  const url = new URL(link)

  if (!LINK_SCHEMES.some((scheme) => url.protocol === `${scheme}:`)) return null

  if (url.host === "settings" && url.pathname === "/mcp") return "/settings/mcp"

  if (url.host === "signed-in") return signedInPath(url.searchParams)

  const invite = /^\/?([A-Za-z0-9_-]{4,64})$/.exec(url.host === "invite" ? url.pathname : "")?.[1]

  return invite ? `/sign-up?invite=${encodeURIComponent(invite)}` : null
}

/** Why a Google sign-in in the browser came back without a token. */
const GOOGLE_ERRORS = new Set(["no-account", "failed", "unavailable"])

/**
 * Sign-in finishing a Google sign-in: with a ticket to redeem, or with
 * the reason it failed. Anything else is ignored.
 */
function signedInPath(params: URLSearchParams): string | null {
  const ticket = params.get("ticket")
  const handoff = params.get("handoff")

  if (
    ticket &&
    handoff &&
    /^[A-Za-z0-9_-]{32,64}$/.test(ticket) &&
    /^[A-Za-z0-9_-]{32,64}$/.test(handoff)
  ) {
    return `/sign-in?ticket=${encodeURIComponent(ticket)}&handoff=${encodeURIComponent(handoff)}`
  }

  const error = params.get("error")

  return error && GOOGLE_ERRORS.has(error) ? `/sign-in?google=${error}` : null
}
