import { type AuthEnv, getAuth } from "./better-auth"

export interface Identity {
  id: string
  email: string
}

/** The signed-in user behind a request (Better Auth session cookie), or null. */
export async function identify(request: Request, env: AuthEnv): Promise<Identity | null> {
  const session = await getAuth(env).api.getSession({ headers: request.headers })

  return session ? { id: session.user.id, email: session.user.email } : null
}
