// tryvex.cc Worker. Static files are served by the assets layer before this
// runs (see run_worker_first in wrangler.toml), except the homepage and API.

export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  WAITLIST_LIMITER: RateLimit
}

const MAX_BODY_BYTES = 2048
const EMAIL_MAX_LENGTH = 254
// One @, a local part, and at least two domain labels separated by dots.
// Each domain label is alphanumeric, may hold inner hyphens, but cannot start
// or end with one. That rejects a@b..com and a@-example.com without turning
// away ordinary addresses such as user+tag@sub.example.com.
const DOMAIN_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
const EMAIL_PATTERN = new RegExp(`^[^\\s@]{1,64}@${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})+$`)
const MARKDOWN_PAGES: Record<string, string> = {
  "/about": "/about.md",
  "/privacy": "/privacy.md",
}
const HOME_MARKDOWN = `---
title: Vex
description: Your own team of AI bots.
canonical: https://tryvex.cc/
---

# Vex

Vex is your own team of AI bots. The product is not yet publicly available.
Join the early-access waitlist at https://tryvex.cc/ by entering your email.

For more information, see https://tryvex.cc/llms.txt.
`
const AGENT_MARKDOWN = `# Vex: agent information

Vex is a personal team of AI bots. The product is in development and is not yet publicly available.

## Access

The public website is an early-access waitlist. No account or authentication is required. The homepage has an email form; submit an address only with its owner's permission. Waitlist entries cannot be viewed through a public API.

## Capabilities and endpoint

The only public action is joining the waitlist. POST /api/waitlist accepts a JSON object with an email field, or an HTML form with an email field. Set Accept: application/json for a JSON response. A successful request returns HTTP 200 with {"ok":true}; an invalid address returns HTTP 400. Submitting the same address again does not create a duplicate entry.

## Security and limits

Browser requests with an Origin header must come from the same origin. Submissions are limited to 10 requests per minute per IP address per Cloudflare location. A request exceeding the limit receives HTTP 429. Do not submit addresses without permission.

## Pricing

Joining the waitlist is free. Product pricing has not been announced.

## Links

- Homepage: https://tryvex.cc/
- About: https://tryvex.cc/about
- Privacy: https://tryvex.cc/privacy
- Pricing: https://tryvex.cc/pricing.md
- Agent guidance: https://tryvex.cc/llms.txt
- Sitemap: https://tryvex.cc/sitemap.xml
`
const HOME_LINKS =
  '</index.md>; rel="alternate"; type="text/markdown", </sitemap.xml>; rel="sitemap", </llms.txt>; rel="describedby"; type="text/plain"'

/** Normalizes and validates an email field. An empty result means invalid. */
export function normalizedEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : ""

  return email.length > 0 && email.length <= EMAIL_MAX_LENGTH && EMAIL_PATTERN.test(email)
    ? email
    : ""
}

/** Picks the rate-limit key: the header IP first, then Cloudflare's client IP. */
export function clientIpFrom(request: Request): string | null {
  const cfClientIp = request.cf?.clientIp

  return (
    request.headers.get("cf-connecting-ip") ?? (typeof cfClientIp === "string" ? cfClientIp : null)
  )
}

function acceptsMarkdown(request: Request): boolean {
  const accept = request.headers.get("accept") ?? ""

  return accept.split(",").some((entry) => {
    const [type, ...params] = entry.trim().toLowerCase().split(";")
    const quality = params.map((param) => param.trim()).find((param) => param.startsWith("q="))

    return (
      type?.trim() === "text/markdown" && (quality === undefined || Number(quality.slice(2)) > 0)
    )
  })
}

function markdownResponse(request: Request, body: string, status = 200): Response {
  return new Response(request.method === "HEAD" ? null : body, {
    status,
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "no-store",
      vary: "Accept",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    },
  })
}

function result(request: Request, message: string, status = 200): Response {
  const headers = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
  }

  if ((request.headers.get("accept") ?? "").includes("application/json")) {
    return Response.json(status === 200 ? { ok: true } : { ok: false, error: message }, {
      status,
      headers,
    })
  }

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>vex</title><style>body{font:16px system-ui;background:#090909;color:#f5f5f5;display:grid;place-content:center;min-height:95vh;text-align:center}a{color:inherit}</style></head><body><main><p>${message}</p><a href="/">back to vex</a></main></body></html>`

  return new Response(html, {
    status,
    headers: { ...headers, "content-type": "text/html; charset=utf-8" },
  })
}

class TooLarge extends Error {}

// Reads at most MAX_BODY_BYTES, even when no content-length was sent.
async function readBody(request: Request): Promise<string> {
  if (!request.body) return ""

  const chunks: Uint8Array[] = []
  let size = 0

  for await (const chunk of request.body) {
    size += chunk.byteLength

    if (size > MAX_BODY_BYTES) throw new TooLarge()

    chunks.push(chunk)
  }

  const bytes = new Uint8Array(size)
  let offset = 0

  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  return new TextDecoder().decode(bytes)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function readFields(request: Request): Promise<Record<string, unknown>> {
  const text = await readBody(request)

  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    return Object.fromEntries(new URLSearchParams(text))
  }

  const parsed: unknown = JSON.parse(text)

  // null, arrays and bare values have no fields.
  return isRecord(parsed) ? parsed : {}
}

async function joinWaitlist(request: Request, env: Env): Promise<Response> {
  // Browsers always send Origin on a cross-site POST. Only this site's own
  // pages may post, so other sites cannot sign people up without their say.
  const origin = request.headers.get("origin")

  if (origin !== null && origin !== new URL(request.url).origin) {
    return result(request, "Not allowed.", 403)
  }

  // Per visitor IP, so one script cannot flood the list. Households behind
  // one address still get plenty of room. A missing IP must not put everyone
  // in one shared bucket, so skip limiting rather than throttle all visitors.
  const clientIp = clientIpFrom(request)

  if (clientIp) {
    const { success } = await env.WAITLIST_LIMITER.limit({ key: clientIp })

    if (!success) return result(request, "Too many tries. Wait a minute.", 429)
  }

  const declared = Number(request.headers.get("content-length") ?? "0")

  if (declared > MAX_BODY_BYTES) return result(request, "Request too large.", 413)

  let fields: Record<string, unknown>

  try {
    fields = await readFields(request)
  } catch (error) {
    if (error instanceof TooLarge) return result(request, "Request too large.", 413)

    return result(request, "Could not read that request.", 400)
  }

  // The hidden "hp_note" field is left empty by people and filled by bots.
  // Its name matches no autofill rule, so browsers leave it alone too.
  // Pretend it worked so bots learn nothing.
  const trap = fields.hp_note

  if (typeof trap === "string" && trap.trim() !== "")
    return result(request, "You are on the list. See you soon.")

  const email = normalizedEmail(fields.email)

  if (email === "") return result(request, "Enter a valid email address.", 400)

  try {
    const ip = clientIp && clientIp.length <= 64 ? clientIp : null

    await env.DB.prepare(
      "INSERT OR IGNORE INTO waitlist (email, created_at, ip_address) VALUES (?1, ?2, ?3)",
    )
      .bind(email, Date.now(), ip)
      .run()

    return result(request, "You are on the list. See you soon.")
  } catch {
    console.error("waitlist insert failed")

    return result(request, "That did not go through. Try again in a moment.", 500)
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    const { pathname } = url

    if (pathname === "/api/waitlist") {
      if (request.method === "POST") return joinWaitlist(request, env)

      const response = result(request, "Method not allowed.", 405)

      response.headers.set("allow", "POST")

      return response
    }

    if (pathname.startsWith("/api/")) return result(request, "Not found.", 404)

    const isRead = request.method === "GET" || request.method === "HEAD"
    const markdown = isRead && acceptsMarkdown(request)
    const mdPath = MARKDOWN_PAGES[pathname]

    if (mdPath !== undefined && markdown) {
      const md = await env.ASSETS.fetch(new Request(new URL(mdPath, request.url), request))

      return markdownResponse(request, await md.text())
    }

    if (pathname === "/index.md" && isRead) return markdownResponse(request, HOME_MARKDOWN)

    if (pathname === "/" && isRead && url.searchParams.get("mode") === "agent") {
      const response = markdownResponse(request, AGENT_MARKDOWN)

      response.headers.set("link", HOME_LINKS)

      return response
    }

    if (pathname === "/" && markdown) {
      const response = markdownResponse(request, HOME_MARKDOWN)

      response.headers.set("link", HOME_LINKS)

      return response
    }

    const asset = await env.ASSETS.fetch(request)

    if (asset.status === 404 && markdown) {
      return markdownResponse(
        request,
        "# Page not found\n\nThis page does not exist. See https://tryvex.cc/llms.txt for information about Vex.\n",
        404,
      )
    }

    if (pathname !== "/" && asset.status !== 404 && mdPath === undefined) return asset

    const response = new Response(asset.body, asset)

    response.headers.append("vary", "Accept")

    if (pathname === "/") response.headers.set("link", HOME_LINKS)

    return response
  },
} satisfies ExportedHandler<Env>
