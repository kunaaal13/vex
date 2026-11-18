import type { Role } from "@vex/core/auth/roles"

export interface SignUpFacts {
  email: string
  ownerEmail: string
  /** Whether a user already holds the `owner` role. */
  ownerExists: boolean
  /** A verified identity or an instance setup code proves the first owner. */
  ownerAuthorized: boolean
  /** The invite named by the sign-up request, or null when none was given or it does not exist. */
  invite: { email: string | null; usedAt: Date | null } | null
  /** The deployment's own door is open (its access code, or a local checkout): members need no invite. */
  accessGranted: boolean
}

export type SignUpDecision =
  | { allowed: true; role: Role; spendsInvite: boolean }
  | { allowed: false; reason: string }

const normalize = (email: string) => email.trim().toLowerCase()

/** Invite-only sign-up. The first owner must also prove control of the address or setup code. */
export function decideSignUp(facts: SignUpFacts): SignUpDecision {
  const email = normalize(facts.email)

  if (email === normalize(facts.ownerEmail) && !facts.ownerExists) {
    if (!facts.ownerAuthorized)
      return {
        allowed: false,
        reason: "A verified email address or a valid owner setup code is required",
      }

    return { allowed: true, role: "owner", spendsInvite: false }
  }

  if (facts.accessGranted) return { allowed: true, role: "member", spendsInvite: false }

  if (!facts.invite) return { allowed: false, reason: "A valid invite code is required" }

  if (facts.invite.usedAt) return { allowed: false, reason: "This invite was already used" }

  if (facts.invite.email && normalize(facts.invite.email) !== email) {
    return { allowed: false, reason: "This invite is for a different email" }
  }

  return { allowed: true, role: "member", spendsInvite: true }
}
