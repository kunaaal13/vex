// WorkOS sign-in for the desktop app finishes in the system browser. The app picks a random nonce
// and verifier, and opens `/desktop/workos` with the nonce and verifier hash. Once AuthKit signs it
// in, the callback returns a verifier-bound ticket in a local app link.

/** How long the browser has to finish signing in after the app opened it. */
export const SIGN_IN_STATE_SECONDS = 600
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
