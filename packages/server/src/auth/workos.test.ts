import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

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

// SAFETY: with a client passed in, inviteBuyer reads only these three settings and makes no
// network call. It reaches the database only to ask whether a matching WorkOS user already belongs
// to a Vex account.
const ENV = {
  WORKOS_API_KEY: "sk_test",
  WORKOS_CLIENT_ID: "client_test",
  WORKOS_COOKIE_PASSWORD: "a".repeat(32),
} as WorkosEnv

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "workos-invite-test",
        compatibilityDate: "2026-11-01",
        manifest: {
          mainModule: "index.js",
          modules: {
            "index.js": {
              type: "esm",
              contents: "export default { fetch() { return new Response('ok') } }",
            },
          },
        },
        env: { DB: { type: "d1", id: "workos-invite-test" } },
      },
    },
  ],
})
let db: D1Database

/** How long a hook here may take to boot local workerd and apply the file's migrations. */
const WORKER_RUNTIME_TIMEOUT_MS = 60_000

setDefaultTimeout(WORKER_RUNTIME_TIMEOUT_MS)

beforeAll(async () => {
  db = await mf.getD1Database("DB")

  for (const migration of ["0000_init.sql", "0003_workos.sql"]) {
    const source = await readFile(new URL(`../../migrations/${migration}`, import.meta.url), "utf8")

    for (const statement of source.split("--> statement-breakpoint")) {
      await db.prepare(statement).run()
    }
  }

  await db
    .prepare("INSERT INTO user (id, name, email, workos_user_id) VALUES (?, ?, ?, ?)")
    .bind("user_renewal", "Renewal", "renewal@example.com", "workos_renewal")
    .run()
})

afterAll(() => mf.dispose())

function client(options: {
  open?: { organizationId: string | null; state: string }[]
  users?: { email: string; id: string }[]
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

test("an address that already signs in to Vex is not invited again", async () => {
  const sent: string[] = []

  expect(
    await inviteBuyer(
      { ...ENV, DB: db },
      " renewal@example.com ",
      client({ sent, users: [{ email: "Renewal@Example.com", id: "workos_renewal" }] }),
    ),
  ).toBe("existing")
  expect(sent).toEqual([])
})

test("an identity WorkOS knows but Vex never provisioned still gets the invitation", async () => {
  const sent: string[] = []

  expect(
    await inviteBuyer(
      { ...ENV, DB: db },
      "renewal@example.com",
      client({ sent, users: [{ email: "renewal@example.com", id: "workos_unclaimed" }] }),
    ),
  ).toBe("sent")
  expect(sent).toEqual(["renewal@example.com"])
})
