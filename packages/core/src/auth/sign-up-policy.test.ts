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
      accessGranted: false,
    }),
  ).toEqual({ allowed: true, role: "owner", spendsInvite: false })

  expect(
    decideSignUp({
      email: "member@example.com",
      ownerEmail: "owner@example.com",
      ownerExists: true,
      ownerAuthorized: false,
      invite: { email: "member@example.com", usedAt: null },
      accessGranted: false,
    }),
  ).toEqual({ allowed: true, role: "member", spendsInvite: true })
})

test("the deployment's open door admits a member; the owner still proves the address", () => {
  expect(
    decideSignUp({
      email: "stranger@example.com",
      ownerEmail: "owner@example.com",
      ownerExists: true,
      ownerAuthorized: false,
      invite: null,
      accessGranted: true,
    }),
  ).toEqual({ allowed: true, role: "member", spendsInvite: false })

  expect(
    decideSignUp({
      email: "owner@example.com",
      ownerEmail: "owner@example.com",
      ownerExists: false,
      ownerAuthorized: false,
      invite: null,
      accessGranted: true,
    }),
  ).toEqual({
    allowed: false,
    reason: "A verified email address or a valid owner setup code is required",
  })
})
