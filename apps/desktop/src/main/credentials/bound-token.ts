import { z } from "zod"

/**
 * The session token as it is saved: with the origin it was issued by, so it is only ever sent back
 * there. Pure: `session-token.ts` keeps it in the secret store.
 */

/** A saved token and the Vex origin that issued it. */
export interface BoundToken {
  origin: string
  token: string
}

/** The saved form, as JSON. */
const SavedToken = z.object({ origin: z.string().min(1), token: z.string().min(1) })

/** The saved text for `token`, bound to `origin`. */
export function encodeBoundToken(bound: BoundToken): string {
  return JSON.stringify(bound)
}

/**
 * The token in a saved secret. A secret saved before tokens carried their origin is a bare token;
 * it was issued by the origin a build talks to by default (`legacyOrigin`), so it stays bound
 * there and is never sent anywhere else.
 */
export function decodeBoundToken(saved: string, legacyOrigin: string): BoundToken | null {
  if (!saved) return null

  if (!saved.startsWith("{")) return { origin: legacyOrigin, token: saved }

  try {
    return SavedToken.safeParse(JSON.parse(saved)).data ?? null
  } catch {
    return null
  }
}

/** `url`'s web origin, a socket's (`wss:`) given as its page origin (`https:`); null for others. */
export function webOrigin(url: string): string | null {
  if (!URL.canParse(url)) return null

  const parsed = new URL(url)
  const schemes: Partial<Record<string, string>> = {
    "https:": "https:",
    "http:": "http:",
    "wss:": "https:",
    "ws:": "http:",
  }
  const scheme = schemes[parsed.protocol]

  return scheme ? `${scheme}//${parsed.host}` : null
}

/** The token to send with a request to `url`: only when `url` is on the origin that issued it. */
export function tokenFor(bound: BoundToken | null, url: string): string | null {
  if (!bound) return null

  return webOrigin(url) === bound.origin ? bound.token : null
}
