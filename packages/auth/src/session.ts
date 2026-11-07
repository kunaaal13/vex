import { type AuthEnv, getAuth } from "./better-auth"
import { isDisabled } from "./usage"

export interface Identity {
  id: string
  email: string
}

/** The signed-in user behind a request (Better Auth session cookie), or null; a user the owner turned off is null too. */
export async function identify(request: Request, env: AuthEnv): Promise<Identity | null> {
  const session = await getAuth(env).api.getSession({ headers: request.headers })

  if (!session) return null

  const disabled = await isDisabled(env.DB, session.user.id)

  if (disabled) return null

  return { id: session.user.id, email: session.user.email }
}
