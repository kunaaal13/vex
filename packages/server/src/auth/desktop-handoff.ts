// Google sign-in for the desktop app finishes in the system browser. The app picks a random
// nonce and verifier, and opens `/desktop/google` with the nonce and verifier hash.
// Once Google signs it in, `/desktop/signed-in` returns a verifier-bound ticket in a local app link.

/** The cookie that carries the app's nonce through Google's sign-in. */
export const HANDOFF_COOKIE = "kriya_handoff"
/** The hash of the verifier kept by the app. */
export const HANDOFF_CHALLENGE_COOKIE = "kriya_handoff_challenge"

/** How long the browser has to finish signing in after the app opens it. */
export const HANDOFF_COOKIE_SECONDS = 600
/** How long a returned ticket remains available for redemption. */
export const HANDOFF_TOKEN_SECONDS = 180

/** Whether `value` is a nonce the app could have made: 32 to 64 URL-safe characters. */
export function isHandoffNonce(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && /^[A-Za-z0-9_-]{32,64}$/.test(value)
}

/** Creates an unpredictable verifier or ticket. */
export function newHandoffSecret(): string {
  return btoa(String.fromCodePoint(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** Binds a returned ticket to the verifier held by the desktop app. */
export async function handoffChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))

  return btoa(String.fromCodePoint(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** Compares fixed-length encoded challenges without an early exit. */
export function sameHandoffChallenge(left: string, right: string): boolean {
  if (left.length !== 43 || right.length !== 43) return false

  let difference = 0

  for (let i = 0; i < 43; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i)

  return difference === 0
}

/** The storage key for a short-lived, verifier-bound handoff ticket. */
export function handoffKey(ticket: string): string {
  return `desktop-handoff:${ticket}`
}
