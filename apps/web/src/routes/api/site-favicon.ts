import { identify } from "@kriyabot/auth/session"
import { createFileRoute } from "@tanstack/react-router"
import { env } from "cloudflare:workers"

/** A bare hostname: labels of letters, digits and hyphens, with a dot somewhere. */
const HOST = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/

/** Raster types only: an SVG from a third party could carry script. */
const IMAGE_TYPES = new Set([
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/jpeg",
  "image/gif",
  "image/webp",
])

const MAX_BYTES = 100_000

const DAY = 86_400

/** Where a site's icon comes from, best first. Google answers 404 for sites it has no icon for. */
const sources = (host: string) => [
  `https://www.google.com/s2/favicons?domain=${host}&sz=64`,
  `https://icons.duckduckgo.com/ip3/${host}.ico`,
]

async function fetchIcon(source: string): Promise<Response | null> {
  const response = await fetch(source, { signal: AbortSignal.timeout(3000) }).catch(() => null)

  if (!response?.ok) return null

  const type = response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() ?? ""

  if (!IMAGE_TYPES.has(type)) return null

  const bytes = await response.arrayBuffer()

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null

  return new Response(bytes, {
    headers: {
      "Content-Type": type,
      "Cache-Control": `private, max-age=${DAY}`,
      "X-Content-Type-Options": "nosniff",
    },
  })
}

/**
 * A website's favicon by hostname, for link chips in chat. Signed-in only, so it is no open proxy;
 * the Worker fetches it so the browser never asks a third party, and caches it a week per host.
 */
export const Route = createFileRoute("/api/site-favicon")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await identify(request, env)

        if (!user) return new Response("Unauthorized", { status: 401 })

        const host = new URL(request.url).searchParams.get("domain")?.toLowerCase() ?? ""

        if (!HOST.test(host)) return new Response("Bad domain", { status: 400 })

        const cache = await caches.open("site-favicon")

        const key = new Request(`https://site-favicon.cache/${host}`)

        const cached = await cache.match(key)

        if (cached) return cached

        for (const source of sources(host)) {
          const icon = await fetchIcon(source)

          if (!icon) continue

          const stored = icon.clone()

          stored.headers.set("Cache-Control", `public, max-age=${7 * DAY}`)
          await cache.put(key, stored)

          return icon
        }

        return new Response("No icon", {
          status: 404,
          headers: { "Cache-Control": `private, max-age=${DAY}` },
        })
      },
    },
  },
})
