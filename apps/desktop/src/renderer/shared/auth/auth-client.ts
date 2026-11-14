import { hasKey, isString } from "@kriyabot/shared/guards"

/** What an auth call answers: nothing on success, else Better Auth's reason. */
export interface AuthResult {
  error: { message: string } | null
}

/**
 * Posts to Better Auth at `/api/auth/*`. The page's own origin: the desktop app passes it to Kriya
 * and keeps the session token itself, so the page never handles it.
 */
/** The sign-up request body; `inviteCode` only when one was given. */
type SignUpBody = { name: string; email: string; password: string; inviteCode?: string }

async function postAuth(path: string, body: Record<string, string>): Promise<AuthResult> {
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

  if (response.ok) return { error: null }

  const answer: unknown = await response.json().catch(() => null)
  const message = hasKey(answer, "message") && isString(answer.message) ? answer.message : null

  return { error: { message: message ?? `Kriya answered ${response.status}. Try again.` } }
}

/** Signs in with email and password. */
export function signIn(input: { email: string; password: string }): Promise<AuthResult> {
  return postAuth("/sign-in/email", input)
}

/** Ends the session here and in Kriya. */
export function signOut(): Promise<AuthResult> {
  return postAuth("/sign-out", {})
}

/**
 * Creates an account, carrying the invite code that the `user.create.before` hook reads from the
 * body (it is not a Better Auth user field).
 */
export function signUpWithInvite(input: {
  name: string
  email: string
  password: string
  inviteCode: string
}): Promise<AuthResult> {
  const body: SignUpBody = { name: input.name, email: input.email, password: input.password }

  if (input.inviteCode) body.inviteCode = input.inviteCode

  return postAuth("/sign-up/email", body)
}

/**
 * Trades the one-time token a Google sign-in in the browser handed back (`kriyabot://signed-in`)
 * for this app's own session; the desktop app keeps the session token, as with email sign-in.
 */
export function finishGoogleSignIn(token: string): Promise<AuthResult> {
  return postAuth("/one-time-token/verify", { token })
}

/** A random nonce for one Google sign-in: the browser carries it, the app polls with it. */
export function newHandoffNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))

  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** The one-time token a finished Google sign-in left for `nonce`, once; null while it runs. */
export async function collectHandoff(nonce: string): Promise<string | null> {
  const response = await fetch(`/api/desktop/handoff/${encodeURIComponent(nonce)}`)

  if (!response.ok) return null

  const answer: unknown = await response.json().catch(() => null)

  return hasKey(answer, "token") && isString(answer.token) ? answer.token : null
}
