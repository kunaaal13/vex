import { Hono } from "hono"

import { readBody } from "../../transport/read-body"
import type { ApiEnv } from "../context"
import { privateMaxAge } from "../no-store"

/** A bare hostname: labels of letters, digits and hyphens, with a dot somewhere. */
const HOST = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/

/** Raster types only: an SVG from a third party could carry script. */
const ICON_TYPES = new Set([
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/jpeg",
  "image/gif",
  "image/webp",
])

const MAX_ICON_BYTES = 100_000
const DAY = 86_400

/** Marks a cached answer that the site has no icon, so its sources are not asked again. */
const NO_ICON = "X-Vex-No-Icon"

/** Where a site's icon comes from, best first. Google answers 404 for sites it has no icon for. */
const iconSources = (host: string) => [
  `https://www.google.com/s2/favicons?domain=${host}&sz=64`,
  `https://icons.duckduckgo.com/ip3/${host}.ico`,
]

async function fetchIcon(source: string): Promise<Response | null> {
  const response = await fetch(source, { signal: AbortSignal.timeout(3000) }).catch(() => null)

  if (!response?.ok) return null

  const type = response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() ?? ""

  if (!ICON_TYPES.has(type)) return null

  const bytes = await readBody(response.body, MAX_ICON_BYTES)

  if (!bytes || bytes.byteLength === 0) return null

  return new Response(bytes, {
    headers: {
      "Content-Type": type,
      "Cache-Control": privateMaxAge(DAY),
      "X-Content-Type-Options": "nosniff",
    },
  })
}

/** The headers a cached icon goes back with: this browser may keep it a day. */
function iconHeaders(cached: Response) {
  return {
    "Content-Type": cached.headers.get("Content-Type") ?? "application/octet-stream",
    "Cache-Control": privateMaxAge(DAY),
    "X-Content-Type-Options": "nosniff",
  }
}

function noIcon() {
  return new Response("No icon", {
    status: 404,
    headers: { "Content-Type": "text/plain", "Cache-Control": privateMaxAge(DAY) },
  })
}

/** Authenticated raster favicon proxy and cache. */
export const icons = new Hono<ApiEnv>()
  /**
   * A website's favicon by hostname, for link chips in chat. Signed-in only, so it is no open
   * proxy; cached a week per host.
   */
  .get("/site-favicon", async (c) => {
    const host = c.req.query("domain")?.toLowerCase() ?? ""

    if (!HOST.test(host)) return c.text("Bad domain", 400)

    const cache = await caches.open("site-favicon")
    const key = new Request(`https://site-favicon.cache/${host}`)
    const cached = await cache.match(key)

    if (cached?.headers.has(NO_ICON)) return noIcon()

    if (cached) return new Response(cached.body, { headers: iconHeaders(cached) })

    for (const source of iconSources(host)) {
      const icon = await fetchIcon(source)

      if (!icon) continue

      const stored = icon.clone()

      stored.headers.set("Cache-Control", `public, max-age=${7 * DAY}`)
      await cache.put(key, stored)

      return icon
    }

    // A site with no icon stays without one for a day: no source is asked again for it until then.
    await cache.put(
      key,
      new Response(null, {
        headers: { [NO_ICON]: "1", "Cache-Control": `public, max-age=${DAY}` },
      }),
    )

    return noIcon()
  })
