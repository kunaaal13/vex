import {
  browserAnalyticsSession,
  type PosthogEnv,
  trackWaitlistSignup,
} from "@vex/server/analytics/posthog"

import { storeWaitlistSignup, type WaitlistStorageEnv } from "./waitlist-storage"

/** Storage and per-address throttling for the public signup. */
export interface WaitlistBindings extends PosthogEnv, WaitlistStorageEnv {
  WAITLIST_LIMITER?: RateLimit
}

const UNAVAILABLE = "The waitlist is temporarily unavailable. Try again shortly."
const MAX_BODY_BYTES = 2048
const EMAIL_MAX_LENGTH = 254
// One @, a local part, and at least two domain labels separated by dots.
// Each domain label is alphanumeric, may hold inner hyphens, but cannot start
// or end with one. That rejects a@b..com and a@-example.com without turning
// away ordinary addresses such as user+tag@sub.example.com.
const DOMAIN_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
const EMAIL_PATTERN = new RegExp(`^[^\\s@]{1,64}@${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})+$`)

/** Normalizes and validates an email field. An empty result means invalid. */
export function normalizedEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : ""

  return email.length > 0 && email.length <= EMAIL_MAX_LENGTH && EMAIL_PATTERN.test(email)
    ? email
    : ""
}

/** Picks the rate-limit key: Cloudflare's client IP first, then the header it sets on proxied traffic. */
export function clientIpFrom(request: Request): string | null {
  const cfClientIp = request.cf?.clientIp

  if (typeof cfClientIp === "string") return cfClientIp

  return request.headers.get("cf-connecting-ip")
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

async function joinWaitlist(
  request: Request,
  env: WaitlistBindings,
  ctx?: ExecutionContext,
): Promise<Response> {
  // Browsers always send Origin on a cross-site POST. Only this site's own
  // pages may post, so other sites cannot sign people up without their say.
  if (!env.DB || !env.WAITLIST_LIMITER) {
    return result(request, UNAVAILABLE, 503)
  }

  const origin = request.headers.get("origin")

  if (origin !== null && origin !== new URL(request.url).origin) {
    return result(request, "Not allowed.", 403)
  }

  // Per visitor IP, so one script cannot flood the list. Households behind
  // one address still get plenty of room. A missing IP must not put everyone
  // in one shared bucket, so skip limiting rather than throttle all visitors.
  const clientIp = clientIpFrom(request)

  if (clientIp) {
    try {
      const { success } = await env.WAITLIST_LIMITER.limit({ key: clientIp })

      if (!success) return result(request, "Too many tries. Wait a minute.", 429)
    } catch {
      console.error("waitlist rate limit unavailable")

      return result(request, UNAVAILABLE, 503)
    }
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
    const createdAt = Date.now()
    const joined = await storeWaitlistSignup(env.DB, env, email, createdAt)

    if (joined) {
      const sessionId = browserAnalyticsSession(env, request, fields.analytics_session)

      ctx?.waitUntil(trackWaitlistSignup(env, email, createdAt, sessionId))
    }

    return result(request, "You are on the list. See you soon.")
  } catch {
    console.error("waitlist insert failed")

    return result(request, "That did not go through. Try again in a moment.", 500)
  }
}

/** Accept a waitlist signup while the public site is in waitlist mode. */
export function waitlistRequest(
  request: Request,
  env: WaitlistBindings,
  checkout: boolean,
  ctx?: ExecutionContext,
): Promise<Response> | Response {
  if (checkout) return result(request, "The waitlist is closed.", 404)

  if (request.method === "POST") return joinWaitlist(request, env, ctx)

  const response = result(request, "Method not allowed.", 405)

  response.headers.set("allow", "POST")

  return response
}
