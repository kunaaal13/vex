/**
 * Local development sign-in.
 *
 * A fresh checkout has no account, so the app opens on the sign-in screen and there is no way in
 * without an invite. This module creates and signs in a local owner account so `bun run dev` lands
 * you in the app.
 *
 * It is gated on `import.meta.env.DEV`, which Vite replaces with `false` in a production build and
 * then dead-code-eliminates, so none of this reaches a released app. The server side is gated too
 * (see the API Vite config): the endpoint accepts requests only in the Vite dev server, so a
 * built instance cannot be talked into minting an owner. Do not expose the dev server publicly.
 */

/** The local account the dev sign-in creates. Matches `OWNER_EMAIL` in `apps/api/.dev.vars`. */
export const DEV_ACCOUNT = {
  name: "Local Dev",
  email: "kartik@localhost.dev",
  password: "vex-local-dev-password",
} as const

/** Whether this build is a development build. False in anything shipped. */
export function isDevBuild(): boolean {
  return import.meta.env.DEV
}

export interface DevSignInResult {
  ok: boolean
  /** What went wrong, for the button's error line. */
  message?: string
}

/**
 * Creates the local owner account if it does not exist, then signs in. Safe to call repeatedly:
 * an existing account just signs in.
 */
export async function devSignIn(): Promise<DevSignInResult> {
  if (!isDevBuild()) return { ok: false, message: "Not a development build." }

  const response = await fetch("/api/dev/sign-in", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(DEV_ACCOUNT),
  })

  if (response.ok) return { ok: true }

  const answer: unknown = await response.json().catch(() => null)
  const message =
    typeof answer === "object" && answer !== null && "message" in answer
      ? String(answer.message)
      : `Vex answered ${response.status}.`

  return { ok: false, message }
}
