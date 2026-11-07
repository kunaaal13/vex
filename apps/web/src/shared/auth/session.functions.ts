import { getAuth } from "@kriyabot/auth/better-auth"
import { roleOf } from "@kriyabot/auth/invites"
import { isDisabled } from "@kriyabot/auth/usage"
import type { Role } from "@kriyabot/database/d1/membership"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { env } from "cloudflare:workers"

export interface SessionUser {
  id: string
  email: string
  name: string
  /** Owners and admins see the People page. */
  role: Role | null
}

/**
 * The signed-in user for route guards, or null (also for a user the owner turned off). Runs on
 * the server; callable from the client.
 */
export const getSessionUser = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionUser | null> => {
    const session = await getAuth(env).api.getSession({ headers: getRequest().headers })

    if (!session) return null

    const disabled = await isDisabled(env.DB, session.user.id)

    if (disabled) return null

    const role = await roleOf(env.DB, session.user.id)

    return { id: session.user.id, email: session.user.email, name: session.user.name, role }
  },
)
