import { Hono } from "hono"

import { readBody } from "../../transport/read-body"
import type { ApiEnv } from "../context"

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
      "Cache-Control": `private, max-age=${DAY}`,
      "X-Content-Type-Options": "nosniff",
    },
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

    if (cached) return cached

    for (const source of iconSources(host)) {
      const icon = await fetchIcon(source)

      if (!icon) continue

      const stored = icon.clone()

      stored.headers.set("Cache-Control", `public, max-age=${7 * DAY}`)
      await cache.put(key, stored)

      return icon
    }

    return c.text("No icon", 404, { "Cache-Control": `private, max-age=${DAY}` })
  })
