import type { Role } from "@vex/core/auth/roles"

import { api } from "@/shared/api/api-client"
import { desktopBridge } from "@/shared/lib/desktop"

/** The signed-in user, as route guards and the shell see them. */
export interface SessionUser {
  id: string
  email: string
  name: string
  onboarding?: "pending" | "later" | "skipped" | "complete" | null | undefined
  onboardingStep?: "name" | "computer" | undefined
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

/** Every navigation asks, so one answer serves them all until the next recheck. */
const RECENT_MS = 60_000

let recent: { at: number; user: Promise<SessionUser | null> } | null = null

/** A sign-out or a lost session must be visible to the next navigation, not a minute later. */
export function forgetSession() {
  recent = null
}

/** The signed-in user for route guards, or null (signed out, or turned off by the owner). */
export async function getSessionUser({ fresh = false } = {}): Promise<SessionUser | null> {
  if (!fresh && recent && Date.now() - recent.at < RECENT_MS) return recent.user

  const user = readSession()

  recent = { at: Date.now(), user }

  function forgetThisRead() {
    if (recent?.user === user) forgetSession()
  }

  // A signed-out or failed read is not an answer worth reusing.
  void user.then((value) => (value === null ? forgetThisRead() : undefined), forgetThisRead)

  return user
}

async function readSession(): Promise<SessionUser | null> {
  const response = await api.v1.session.$get()

  if (response.status === 401) return null

  if (!response.ok) throw new Error(`Vex answered ${response.status}. Try again.`)

  return response.json()
}
