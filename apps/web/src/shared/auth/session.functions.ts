import { getAuth } from "@kriyabot/auth/better-auth"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { env } from "cloudflare:workers"

export interface SessionUser {
  id: string
  email: string
  name: string
}

/** The signed-in user for route guards, or null. Runs on the server; callable from the client. */
export const getSessionUser = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionUser | null> => {
    const session = await getAuth(env).api.getSession({ headers: getRequest().headers })

    if (!session) return null

    return { id: session.user.id, email: session.user.email, name: session.user.name }
  },
)
