import { expect, test } from "bun:test"

import { decideSignUp } from "./sign-up-policy"

test("verified bootstrap ownership and invited membership keep their assigned roles", () => {
  expect(
    decideSignUp({
      email: "Owner@Example.com",
      ownerEmail: "owner@example.com",
      ownerExists: false,
      ownerAuthorized: true,
      invite: null,
    }),
  ).toEqual({ allowed: true, role: "owner", spendsInvite: false })

  expect(
    decideSignUp({
      email: "member@example.com",
      ownerEmail: "owner@example.com",
      ownerExists: true,
      ownerAuthorized: false,
      invite: { email: "member@example.com", usedAt: null },
    }),
  ).toEqual({ allowed: true, role: "member", spendsInvite: true })
})
