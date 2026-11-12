import type { Role } from "@kriyabot/database/d1/membership"

import { api } from "@/shared/api/api-client"

/** The signed-in user, as route guards and the shell see them. */
export interface SessionUser {
  id: string
  email: string
  name: string
  /** Owners and admins see the People page. */
  role: Role | null
}

/** The signed-in user for route guards, or null (signed out, or turned off by the owner). */
export async function getSessionUser(): Promise<SessionUser | null> {
  const response = await api.v1.session.$get()

  if (response.status === 401) return null

  if (!response.ok) throw new Error(`Kriya answered ${response.status}. Try again.`)

  return response.json()
}
