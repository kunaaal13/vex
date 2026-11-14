/** Kriya's address when nothing else names one: the local dev server. */
export const DEV_APP_URL = "http://localhost:3000"

/** The page's own scheme and host: `app://kriyabot`, served by the main process. */
export const PAGE_SCHEME = "app"
export const PAGE_HOST = "kriyabot"
export const PAGE_ORIGIN = `${PAGE_SCHEME}://${PAGE_HOST}`

/** Requests under this path go to Kriya's API (with the session); the rest is the page. */
export const API_PATH = "/api/"

/**
 * Kriya's API origin, from `--url <origin>`, `KRIYABOT_URL`, or the URL baked in at build time, in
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
 * Whether `url` is one of the app's own pages (`app://kriyabot/…`). Compared by scheme and host:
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

/** The app's own link scheme, registered with the OS: `kriyabot://…`. */
export const LINK_SCHEME = "kriyabot"

/**
 * The page a `kriyabot://` link opens, or null for a link the app does not know:
 * `kriyabot://invite/<code>` opens sign-up with the code filled in, and
 * `kriyabot://settings/mcp` (after an MCP server sign-in) opens Settings → Connectors, and
 * `kriyabot://signed-in?token=…` (after Google sign-in in the browser) opens sign-in to finish.
 */
export function deepLinkPath(link: string): string | null {
  if (!URL.canParse(link)) return null

  const url = new URL(link)

  if (url.protocol !== `${LINK_SCHEME}:`) return null

  if (url.host === "settings" && url.pathname === "/mcp") return "/settings/mcp"

  if (url.host === "signed-in") return signedInPath(url.searchParams)

  const invite = /^\/?([A-Za-z0-9_-]{4,64})$/.exec(url.host === "invite" ? url.pathname : "")?.[1]

  return invite ? `/sign-up?invite=${encodeURIComponent(invite)}` : null
}

/** Why a Google sign-in in the browser came back without a token. */
const GOOGLE_ERRORS = new Set(["no-account", "failed", "unavailable"])

/**
 * Sign-in finishing a Google sign-in: with the one-time token to trade for a session, or with
 * the reason it failed. Anything else is ignored.
 */
function signedInPath(params: URLSearchParams): string | null {
  const token = params.get("token")

  if (token && /^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    return `/sign-in?ott=${encodeURIComponent(token)}`
  }

  const error = params.get("error")

  return error && GOOGLE_ERRORS.has(error) ? `/sign-in?google=${error}` : null
}
