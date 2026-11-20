import { WORKOS_SESSION_SECONDS } from "@vex/server/auth/workos"
import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"

const COOKIE = "__Secure-vex_landing"
const DOMAIN = "tryvex.cc"
const OPTIONS = {
  domain: DOMAIN,
  httpOnly: true,
  path: "/",
  secure: true,
  sameSite: "Lax",
} as const

/** Let the public site check an opaque hint through its service binding. */
export function setLandingHint(c: Context, origin: string, hint: string): void {
  if (origin !== "https://app.tryvex.cc" || getCookie(c, COOKIE) === hint) return

  setCookie(c, COOKIE, hint, { ...OPTIONS, maxAge: WORKOS_SESSION_SECONDS })
}

/** Remove the cross-subdomain routing hint when ending a browser session. */
export function clearLandingHint(c: Context, origin: string): void {
  if (origin === "https://app.tryvex.cc") deleteCookie(c, COOKIE, OPTIONS)
}
