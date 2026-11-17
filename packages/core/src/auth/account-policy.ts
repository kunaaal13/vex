import type { Role } from "./roles"

/** What Vex knows about a WorkOS identity and the local accounts it might map to. */
export interface AccountFacts {
  /** WorkOS verified the address. */
  emailVerified: boolean
  /** The Vex user this WorkOS identity already signs in. */
  linkedUserId: string | null
  /** A Vex user on the same address that no WorkOS identity has claimed yet. */
  unclaimedUserId: string | null
  /** A Vex user on the same address already linked to a different WorkOS identity. */
  claimedUserId: string | null
  /** The WorkOS external id, set at import to the Vex user id the identity came from. */
  externalId: string | null
  /** Whether Vex has an owner yet. */
  ownerExists: boolean
  /** Whether the address is the configured owner address. */
  ownerEmail: boolean
  /** An accepted, application-wide WorkOS invitation for this address. */
  invited: boolean
}

export type AccountRefusal =
  | "unverified-email"
  | "claimed-email"
  | "missing-local-user"
  | "not-invited"

export type AccountDecision =
  | { action: "use"; userId: string }
  | { action: "link"; userId: string }
  | { action: "create"; role: Role }
  | { action: "refuse"; reason: AccountRefusal }

/**
 * Sign-in maps a WorkOS identity to one Vex user. An already linked account signs in, an imported
 * one links only on its trusted id, and a new one is created only for the first owner or a person
 * who accepted a WorkOS invitation. Email alone never reaches a local account.
 */
export function decideAccount(facts: AccountFacts): AccountDecision {
  if (!facts.emailVerified) return { action: "refuse", reason: "unverified-email" }

  if (facts.linkedUserId) return { action: "use", userId: facts.linkedUserId }

  if (facts.unclaimedUserId) {
    return facts.externalId === facts.unclaimedUserId
      ? { action: "link", userId: facts.unclaimedUserId }
      : { action: "refuse", reason: "claimed-email" }
  }

  if (facts.claimedUserId) return { action: "refuse", reason: "claimed-email" }

  // An imported identity whose local record is gone must not get an empty account.
  if (facts.externalId) return { action: "refuse", reason: "missing-local-user" }

  if (facts.ownerEmail && !facts.ownerExists) return { action: "create", role: "owner" }

  if (facts.invited) return { action: "create", role: "member" }

  return { action: "refuse", reason: "not-invited" }
}
