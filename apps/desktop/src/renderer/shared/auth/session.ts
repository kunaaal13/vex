import type { Role } from "@vex/core/auth/roles"

import { api } from "@/shared/api/api-client"
import { desktopBridge } from "@/shared/lib/desktop"

/** The signed-in user, as route guards and the shell see them. */
export interface SessionUser {
  id: string
  email: string
  name: string
  /** Owners and admins see the People page. */
  role: Role | null
  /** Older Workers omit this field. */
  cloudCliAvailable?: boolean
  /** The optional public capture configuration from the signed-in Worker. */
  analytics?: {
    token: string
    host: string
    distinctId: string
  } | null
}

/** Preserve native choices and require a configured backend in the browser. */
export function canUseCloudCli(user: SessionUser): boolean {
  return desktopBridge() !== null || user.cloudCliAvailable === true
}

/** The signed-in user for route guards, or null (signed out, or turned off by the owner). */
export async function getSessionUser(): Promise<SessionUser | null> {
  const response = await api.v1.session.$get()

  if (response.status === 401) return null

  if (!response.ok) throw new Error(`Vex answered ${response.status}. Try again.`)

  return response.json()
}
