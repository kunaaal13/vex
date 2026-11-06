import { createAuthClient } from "better-auth/react"

/** Browser side of Better Auth. Same origin, so no base URL. */
export const authClient = createAuthClient()

/**
 * Sign-up carrying the invite code that our `user.create.before` hook reads from the body.
 * Uses the raw endpoint because `inviteCode` is not a Better Auth user field.
 */
export function signUpWithInvite(input: {
  name: string
  email: string
  password: string
  inviteCode: string
}) {
  return authClient.$fetch("/sign-up/email", {
    method: "POST",
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      ...(input.inviteCode ? { inviteCode: input.inviteCode } : {}),
    },
  })
}
