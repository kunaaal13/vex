// Google sign-in for the desktop app finishes in the system browser. The app picks a random
// nonce, opens `/desktop/google?handoff=<nonce>` and polls `/api/desktop/handoff/<nonce>`; the
// browser carries the nonce in a cookie, and once Google signs it in, `/desktop/signed-in`
// leaves a one-time token under that nonce for the app to collect, once.

/** The cookie that carries the app's nonce through Google's sign-in. */
export const HANDOFF_COOKIE = "kriya_handoff"

/** How long the browser has to finish signing in after the app opens it. */
export const HANDOFF_COOKIE_SECONDS = 600

/** How long a finished sign-in waits for the app to collect its token (KV's minimum is 60). */
export const HANDOFF_TOKEN_SECONDS = 180

/** Whether `value` is a nonce the app could have made: 32 to 64 URL-safe characters. */
export function isHandoffNonce(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && /^[A-Za-z0-9_-]{32,64}$/.test(value)
}

/** The `OAUTH_KV` key a finished sign-in's one-time token waits under. */
export function handoffKey(nonce: string): string {
  return `desktop-handoff:${nonce}`
}
