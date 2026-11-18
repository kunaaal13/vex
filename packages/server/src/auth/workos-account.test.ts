import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import type { User } from "@workos-inc/node/worker"
import { Miniflare } from "miniflare"

import { accountFor, inviteBuyer, type WorkosEnv } from "./workos"

const MIGRATIONS = ["0000_init.sql", "0003_workos.sql", "0007_whop-buyers.sql"]

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "account-test",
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
        env: { DB: { type: "d1", id: "account-test" } },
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

  for (const file of MIGRATIONS) {
    const source = await readFile(new URL(`../../migrations/${file}`, import.meta.url), "utf8")

    for (const statement of source.split("--> statement-breakpoint"))
      await db.prepare(statement).run()
  }
})

afterAll(() => mf.dispose())

const env = (): WorkosEnv => ({
  DB: db,
  OWNER_EMAIL: "owner@example.test",
  VEX_ORIGIN: "https://vex.test",
  WORKOS_API_KEY: "sk_test",
  WORKOS_CLIENT_ID: "client_test",
  WORKOS_COOKIE_PASSWORD: "a".repeat(32),
  WHOP_WORKOS_INVITER_ID: "user_billing_issuer",
})

const profile = (input: { id: string; email: string; externalId?: string }): User => ({
  object: "user",
  id: input.id,
  email: input.email,
  emailVerified: true,
  profilePictureUrl: null,
  name: "Imported member",
  firstName: null,
  lastName: null,
  lastSignInAt: null,
  locale: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  externalId: input.externalId ?? null,
  metadata: {},
})

async function seed(input: {
  vexId: string
  email: string
  workosUserId?: string
  grant?: { memberId: string; userId: string | null }
}) {
  await db
    .prepare(
      "insert into user (id, name, email, workos_user_id, email_verified) values (?, ?, ?, ?, 1)",
    )
    .bind(input.vexId, "Imported member", input.email, input.workosUserId ?? null)
    .run()

  if (!input.grant) return

  await db
    .prepare(
      "insert into whop_buyers (email, member_id, user_id, paid_until, checked_at) values (?, ?, ?, ?, ?)",
    )
    .bind(
      input.email,
      input.grant.memberId,
      input.grant.userId,
      Date.now() + 86_400_000,
      Date.now(),
    )
    .run()
}

async function grantOf(email: string) {
  return db
    .prepare("select user_id, paid_until from whop_buyers where email = ?")
    .bind(email)
    .first<{ user_id: string | null; paid_until: number }>()
}

async function linkedIdentity(vexId: string) {
  const row = await db
    .prepare("select workos_user_id from user where id = ?")
    .bind(vexId)
    .first<{ workos_user_id: string | null }>()

  return row?.workos_user_id ?? null
}

test("an imported buyer links its purchase grant to the Vex account", async () => {
  await seed({
    vexId: "vex_imported_buyer",
    email: "imported@example.test",
    grant: { memberId: "mber_imported", userId: null },
  })

  const account = await accountFor(
    env(),
    profile({
      id: "user_workos_imported",
      email: "imported@example.test",
      externalId: "vex_imported_buyer",
    }),
  )

  expect(account).toBe("vex_imported_buyer")
  expect(await linkedIdentity("vex_imported_buyer")).toBe("user_workos_imported")
  expect((await grantOf("imported@example.test"))?.user_id).toBe("vex_imported_buyer")
})

test("an imported grant another account already holds refuses the link", async () => {
  await seed({ vexId: "vex_grant_holder", email: "holder@example.test" })
  await seed({
    vexId: "vex_second_import",
    email: "second@example.test",
    grant: { memberId: "mber_second", userId: "vex_grant_holder" },
  })

  const account = await accountFor(
    env(),
    profile({
      id: "user_workos_second",
      email: "second@example.test",
      externalId: "vex_second_import",
    }),
  )

  expect(account).toBeNull()
  expect(await linkedIdentity("vex_second_import")).toBeNull()
  expect((await grantOf("second@example.test"))?.user_id).toBe("vex_grant_holder")
})

test("an imported account with no purchase links without a grant", async () => {
  await seed({ vexId: "vex_manual_import", email: "manual@example.test" })

  const account = await accountFor(
    env(),
    profile({
      id: "user_workos_manual",
      email: "manual@example.test",
      externalId: "vex_manual_import",
    }),
  )

  expect(account).toBe("vex_manual_import")
  expect(await grantOf("manual@example.test")).toBeNull()
})

const invitationClient = (options: {
  users?: { id: string; email: string }[]
  open?: { organizationId: string | null; state: string }[]
  sent?: string[]
}) => ({
  listUsers: async ({ limit }: { email: string; limit: number }) => ({
    data: (options.users ?? []).slice(0, limit),
  }),
  listInvitations: async ({ limit }: { email: string; limit: number }) => ({
    data: (options.open ?? []).slice(0, limit),
  }),
  sendInvitation: async ({ email }: { email: string }) => {
    options.sent?.push(email)
  },
})

test("a Vex account under the second WorkOS user on an address is still found", async () => {
  await seed({
    vexId: "vex_twice",
    email: "twice@example.test",
    workosUserId: "user_second_on_address",
  })
  const sent: string[] = []

  const result = await inviteBuyer(
    env(),
    "Twice@Example.test",
    invitationClient({
      users: [
        { id: "user_stray_on_address", email: "twice@example.test" },
        { id: "user_second_on_address", email: "TWICE@example.test" },
      ],
      sent,
    }),
  )

  expect(result).toBe("existing")
  expect(sent).toEqual([])
})

test("an older pending invitation still stops a resend", async () => {
  const sent: string[] = []

  const result = await inviteBuyer(
    env(),
    "renewal@example.test",
    invitationClient({
      open: [
        { organizationId: null, state: "revoked" },
        { organizationId: null, state: "pending" },
      ],
      sent,
    }),
  )

  expect(result).toBe("sent")
  expect(sent).toEqual([])
})
