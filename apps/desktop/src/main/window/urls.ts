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

/** The challenge the app sends its dev server, and the proof the server answers it with. */
export const LAUNCH_CHALLENGE_HEADER = "x-vex-challenge"
export const LAUNCH_PROOF_HEADER = "x-vex-proof"

/**
 * Vex's API origin, from `--url <origin>`, `VEX_URL` / `KRIYABOT_URL`, or the URL baked in at build
 * time, in that order. Always an origin, with no path or trailing slash. A packaged app takes an
 * override only over HTTPS (one that is not is skipped), so its session never travels in the clear.
 */
export function resolveAppUrl(input: {
  argv: readonly string[]
  env: string | undefined
  baked: string | undefined
  packaged?: boolean
}): string {
  const index = input.argv.indexOf("--url")
  const fromArgs = index === -1 ? undefined : input.argv[index + 1]
  const allowed = (raw: string | undefined) =>
    raw !== undefined &&
    URL.canParse(raw) &&
    (!input.packaged || new URL(raw).protocol === "https:")
  const override = [fromArgs, input.env].find(allowed)
  const raw = override ?? input.baked ?? DEV_APP_URL

  return new URL(raw).origin
}

/**
 * The dev server `VEX_RENDERER_URL` names: an http origin on loopback with an explicit port, which
 * is all `scripts/dev.ts` sets. Anything else is null, so a stray value cannot point the window,
 * or the page's policy, at another host.
 */
export function resolveDevServerUrl(raw: string | undefined): string | null {
  if (!raw || !URL.canParse(raw)) return null

  const url = new URL(raw)

  if (url.protocol !== "http:") return null

  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null

  if (!url.port || url.username || url.password) return null

  return url.origin
}

/**
 * One of the app's requests, on the dev server's own origin. The path is set on the base rather
 * than resolved against it, so a path that reads like another host cannot leave that origin.
 */
export function devServerUrl(devServer: string, pathname: string, search: string): string {
  const target = new URL(devServer)

  target.pathname = pathname
  target.search = search

  return target.toString()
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

/** A nonce or ticket: 32 to 64 base64url characters, as the browser flow issues them. */
const NONCE_PATTERN = /^[A-Za-z0-9_-]{32,64}$/

/** The search value a failed browser sign-in comes back with. */
export const FAILED_SIGN_IN = "failed"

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
 * `vex://settings/mcp` (after an MCP server sign-in) opens Settings → Plugins, and
 * `vex://signed-in?ticket=…` (after sign-in in the browser) opens sign-in to finish.
 */
export function deepLinkPath(link: string): string | null {
  if (!URL.canParse(link)) return null

  const url = new URL(link)

  if (!LINK_SCHEMES.some((scheme) => url.protocol === `${scheme}:`)) return null

  if (url.host === "settings" && url.pathname === "/mcp") {
    return url.searchParams.get("tab") === "connectors"
      ? "/settings/mcp?tab=connectors"
      : "/settings/mcp"
  }

  return url.host === "signed-in" ? signedInPath(url.searchParams) : null
}

/**
 * Sign-in finishing a browser sign-in. A link counts only when it carries the nonce this window
 * started the attempt with; without it the page cannot tell its own attempt from someone else's
 * link, so the link opens nothing.
 */
function signedInPath(params: URLSearchParams): string | null {
  const handoff = params.get("handoff")
  const ticket = params.get("ticket")

  if (!handoff || !NONCE_PATTERN.test(handoff)) return null

  const nonce = `handoff=${encodeURIComponent(handoff)}`

  if (ticket && NONCE_PATTERN.test(ticket)) {
    return `/sign-in?ticket=${encodeURIComponent(ticket)}&${nonce}`
  }

  return params.get("error") === FAILED_SIGN_IN ? `/sign-in?${nonce}&error=${FAILED_SIGN_IN}` : null
}
