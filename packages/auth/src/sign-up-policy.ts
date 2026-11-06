import type { Role } from "@kriyabot/database/d1/membership"

export interface SignUpFacts {
  email: string
  ownerEmail: string
  /** Whether a user already holds the `owner` role. */
  ownerExists: boolean
  /** The invite named by the sign-up request, or null when none was given or it does not exist. */
  invite: { email: string | null; usedAt: Date | null } | null
}

export type SignUpDecision =
  | { allowed: true; role: Role; spendsInvite: boolean }
  | { allowed: false; reason: string }

const normalize = (email: string) => email.trim().toLowerCase()

/** Invite-only sign-up. The first account on `OWNER_EMAIL` needs no invite and becomes owner. */
export function decideSignUp(facts: SignUpFacts): SignUpDecision {
  const email = normalize(facts.email)

  if (email === normalize(facts.ownerEmail) && !facts.ownerExists) {
    return { allowed: true, role: "owner", spendsInvite: false }
  }

  if (!facts.invite) return { allowed: false, reason: "A valid invite code is required" }

  if (facts.invite.usedAt) return { allowed: false, reason: "This invite was already used" }

  if (facts.invite.email && normalize(facts.invite.email) !== email) {
    return { allowed: false, reason: "This invite is for a different email" }
  }

  return { allowed: true, role: "member", spendsInvite: true }
}
