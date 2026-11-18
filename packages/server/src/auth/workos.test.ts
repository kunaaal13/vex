import { expect, test } from "bun:test"

import { inviteBuyer, missingWorkosSettings, type WorkosEnv } from "./workos"

test("missingWorkosSettings names every setting sign-in cannot work without", () => {
  expect(
    missingWorkosSettings({ WORKOS_API_KEY: "", WORKOS_CLIENT_ID: "", WORKOS_COOKIE_PASSWORD: "" }),
  ).toEqual(["WORKOS_CLIENT_ID", "WORKOS_API_KEY", "WORKOS_COOKIE_PASSWORD"])
  expect(
    missingWorkosSettings({
      WORKOS_API_KEY: "sk_test",
      WORKOS_CLIENT_ID: "",
      WORKOS_COOKIE_PASSWORD: "short",
    }),
  ).toEqual(["WORKOS_CLIENT_ID", "WORKOS_COOKIE_PASSWORD"])
  expect(
    missingWorkosSettings({
      WORKOS_API_KEY: "sk_test",
      WORKOS_CLIENT_ID: "client_test",
      WORKOS_COOKIE_PASSWORD: "a".repeat(32),
    }),
  ).toEqual([])
})

// SAFETY: with a client passed in, inviteBuyer reads only these three settings. The database is
// the real client's cache key and is never reached on that path.
const ENV = {
  WORKOS_API_KEY: "sk_test",
  WORKOS_CLIENT_ID: "client_test",
  WORKOS_COOKIE_PASSWORD: "a".repeat(32),
} as WorkosEnv

function client(options: {
  users?: { email: string }[]
  open?: { organizationId: string | null; state: string }[]
  sent?: string[]
}) {
  return {
    listUsers: async () => ({ data: options.users ?? [] }),
    listInvitations: async () => ({ data: options.open ?? [] }),
    sendInvitation: async ({ email }: { email: string }) => {
      options.sent?.push(email)
    },
  }
}

test("a buyer without an identity is invited once", async () => {
  const sent: string[] = []

  expect(await inviteBuyer(ENV, " Buyer@Example.com ", client({ sent }))).toBe("sent")
  expect(sent).toEqual(["buyer@example.com"])
})

test("an open invitation is not mailed again", async () => {
  const sent: string[] = []

  expect(
    await inviteBuyer(
      ENV,
      "buyer@example.com",
      client({ open: [{ organizationId: null, state: "pending" }], sent }),
    ),
  ).toBe("sent")
  expect(sent).toEqual([])
})

test("an expired or organization invitation does not stand in for a new one", async () => {
  const sent: string[] = []

  await inviteBuyer(
    ENV,
    "buyer@example.com",
    client({ open: [{ organizationId: null, state: "expired" }], sent }),
  )
  await inviteBuyer(
    ENV,
    "buyer@example.com",
    client({ open: [{ organizationId: "org_1", state: "pending" }], sent }),
  )

  expect(sent).toEqual(["buyer@example.com", "buyer@example.com"])
})

test("an address that already has an identity is not invited", async () => {
  const sent: string[] = []

  expect(
    await inviteBuyer(
      ENV,
      "renewal@example.com",
      client({ users: [{ email: "Renewal@Example.com" }], sent }),
    ),
  ).toBe("existing")
  expect(sent).toEqual([])
})
