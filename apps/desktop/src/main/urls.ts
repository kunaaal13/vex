/** Kriya's address when nothing else names one: the local dev server. */
export const DEV_APP_URL = "http://localhost:3000"

/**
 * The web app this window shows, from `--url <origin>`, `KRIYABOT_URL`, or the URL baked in at
 * build time, in that order. Always an origin, with no path or trailing slash.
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

/** Whether `url` is on the app's own origin (a page of Kriya, not somewhere else). */
export function isAppUrl(url: string, appUrl: string): boolean {
  return URL.canParse(url) && new URL(url).origin === appUrl
}

/** Whether `url` may go to the system browser: only web links, never `file:` or app schemes. */
export function isSafeExternalUrl(url: string): boolean {
  if (!URL.canParse(url)) return false

  const { protocol } = new URL(url)

  return protocol === "https:" || protocol === "http:" || protocol === "mailto:"
}
