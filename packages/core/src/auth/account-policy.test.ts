import { describe, expect, test } from "bun:test"

import { type AccountFacts, decideAccount } from "./account-policy"

const facts = (overrides: Partial<AccountFacts> = {}): AccountFacts => ({
  emailVerified: true,
  linkedUserId: null,
  unclaimedUserId: null,
  claimedUserId: null,
  externalId: null,
  ownerExists: true,
  ownerEmail: false,
  invited: false,
  ...overrides,
})

describe("decideAccount", () => {
  test("a linked identity signs in", () => {
    expect(decideAccount(facts({ linkedUserId: "user-1" }))).toEqual({
      action: "use",
      userId: "user-1",
    })
  })

  test("an unverified address never reaches an account", () => {
    expect(decideAccount(facts({ emailVerified: false, invited: true }))).toEqual({
      action: "refuse",
      reason: "unverified-email",
    })
  })

  test("an imported identity links on its trusted id, not its email", () => {
    expect(decideAccount(facts({ unclaimedUserId: "user-2", externalId: "user-2" }))).toEqual({
      action: "link",
      userId: "user-2",
    })

    expect(decideAccount(facts({ unclaimedUserId: "user-2", externalId: "user-3" }))).toEqual({
      action: "refuse",
      reason: "claimed-email",
    })

    expect(decideAccount(facts({ unclaimedUserId: "user-2", invited: true }))).toEqual({
      action: "refuse",
      reason: "claimed-email",
    })
  })

  test("an address another identity already claimed is refused, never inserted over", () => {
    expect(decideAccount(facts({ claimedUserId: "user-5", invited: true }))).toEqual({
      action: "refuse",
      reason: "claimed-email",
    })
  })

  test("an imported identity whose local record is missing gets no empty account", () => {
    expect(decideAccount(facts({ externalId: "user-4", invited: true }))).toEqual({
      action: "refuse",
      reason: "missing-local-user",
    })
  })

  test("the first owner bootstraps, and only the configured address", () => {
    expect(decideAccount(facts({ ownerEmail: true, ownerExists: false }))).toEqual({
      action: "create",
      role: "owner",
    })

    expect(decideAccount(facts({ ownerEmail: true, ownerExists: true }))).toEqual({
      action: "refuse",
      reason: "not-invited",
    })
  })

  test("an accepted invitation creates a member and nothing else does", () => {
    expect(decideAccount(facts({ invited: true }))).toEqual({ action: "create", role: "member" })

    expect(decideAccount(facts())).toEqual({ action: "refuse", reason: "not-invited" })
  })
})
