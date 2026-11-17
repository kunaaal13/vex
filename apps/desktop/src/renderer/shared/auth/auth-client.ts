/** What an auth call answers: nothing on success, else the reason. */
export interface AuthResult {
  error: { message: string } | null
}

/** Ends the session here and in Vex, which also revokes it at WorkOS. */
export async function signOut(): Promise<AuthResult> {
  const response = await fetch("/api/auth/sign-out", { method: "POST" })

  if (response.ok) return { error: null }

  return { error: { message: `Vex answered ${response.status}. Try again.` } }
}

/** A random nonce binding one browser sign-in to the app that started it. */
export function newHandoffNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))

  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** Hashes the verifier without sending it through the browser. */
export async function handoffChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))

  return btoa(String.fromCodePoint(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/**
 * Redeems a browser-returned ticket with the verifier held by this app. Vex keeps the session
 * token in the main process (`set-auth-token`), so nothing here receives it.
 */
export async function collectHandoff(ticket: string, verifier: string): Promise<"complete" | null> {
  const response = await fetch("/api/desktop/handoff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket, verifier }),
  })

  return response.ok ? "complete" : null
}
