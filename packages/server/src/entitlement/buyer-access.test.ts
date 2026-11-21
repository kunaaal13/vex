import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

import { buyerGrantLive, buyerInvite, type BuyerEnv } from "./buyer-access"
import type { WhopSend } from "./whop"

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "buyer-access-test",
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
        env: { DB: { type: "d1", id: "buyer-access-test" } },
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

  for (const file of ["0000_init.sql", "0007_whop-buyers.sql"]) {
    const source = await readFile(new URL(`../../migrations/${file}`, import.meta.url), "utf8")

    for (const statement of source.split("--> statement-breakpoint"))
      await db.prepare(statement).run()
  }
})

afterAll(() => mf.dispose())

const env = (): BuyerEnv => ({ DB: db, WHOP_API_KEY: "apik_test", WHOP_PLAN_ID: "plan_test" })

const MEMBERSHIP = "mem_access_test"

/** A Whop that reports one paid term, counting every request it answers. */
function whop(startedAt: number, endsAt: number) {
  const asked: string[] = []
  const send: WhopSend = async (url) => {
    asked.push(url.pathname)

    if (url.pathname === "/api/v1/memberships") {
      return Response.json({
        data: [
          {
            id: MEMBERSHIP,
            member_id: "mber_access_test",
            variant_id: "plan_test",
            current_period_start: new Date(startedAt).toISOString(),
            current_period_end: new Date(endsAt).toISOString(),
          },
        ],
        page_info: { has_next_page: false },
      })
    }

    return Response.json({
      data: [
        {
          membership_id: MEMBERSHIP,
          status: "paid",
          paid_at: new Date(startedAt).toISOString(),
          refunded_at: null,
          refunded_amount: null,
          total: { amount: "29.00" },
        },
      ],
    })
  }

  return { asked, send }
}

async function seedGrant(input: {
  email: string
  userId: string
  paidUntil: number
  checkedAt: number
}) {
  await db
    .prepare("insert into user (id, name, email, email_verified) values (?, ?, ?, 1)")
    .bind(input.userId, "Buyer", input.email)
    .run()
  await db
    .prepare(
      "insert into whop_buyers (email, member_id, user_id, paid_until, checked_at) values (?, ?, ?, ?, ?)",
    )
    .bind(input.email, "mber_access_test", input.userId, input.paidUntil, input.checkedAt)
    .run()
}

test("a buyer who renewed is checked again instead of trusting a cached lapse", async () => {
  const now = Date.now()

  await seedGrant({
    email: "renewal@example.test",
    userId: "vex_renewal",
    paidUntil: 0,
    checkedAt: now - 20_000,
  })

  const grant = await buyerInvite(db, "renewal@example.test")
  const whopApi = whop(now - 60_000, now + 86_400_000)

  expect(grant).toBeDefined()
  expect(await buyerGrantLive(env(), grant!, false, whopApi.send)).toBe(true)
  expect(whopApi.asked.length).toBeGreaterThan(0)
})

test("a live grant inside its window makes no Whop request", async () => {
  const now = Date.now()

  await seedGrant({
    email: "settled@example.test",
    userId: "vex_settled",
    paidUntil: now + 86_400_000,
    checkedAt: now,
  })

  const grant = await buyerInvite(db, "settled@example.test")
  const whopApi = whop(now - 60_000, now + 86_400_000)

  expect(grant).toBeDefined()
  expect(await buyerGrantLive(env(), grant!, false, whopApi.send)).toBe(true)
  expect(whopApi.asked).toEqual([])
})

/** Whop refusing every request, and Whop unreachable. */
const refusing: WhopSend = async () => new Response("{}", { status: 503 })
const offline: WhopSend = async () => {
  throw new Error("network down")
}

test("a Whop outage keeps a buyer whose stored term has not ended", async () => {
  const now = Date.now()

  await seedGrant({
    email: "outage@example.test",
    userId: "vex_outage",
    paidUntil: now + 86_400_000,
    checkedAt: now - 60_000,
  })

  const grant = await buyerInvite(db, "outage@example.test")

  expect(grant).toBeDefined()
  expect(await buyerGrantLive(env(), grant!, false, refusing)).toBe(true)
})

test("a Whop outage leaves a lapsed grant unknown rather than paid", async () => {
  const now = Date.now()

  await seedGrant({
    email: "outage-lapsed@example.test",
    userId: "vex_outage_lapsed",
    paidUntil: now - 60_000,
    checkedAt: now - 60_000,
  })

  const grant = await buyerInvite(db, "outage-lapsed@example.test")

  expect(grant).toBeDefined()
  expect(await buyerGrantLive(env(), grant!, false, offline)).toBeNull()
})

test("concurrent checks of one membership share a single Whop call", async () => {
  const now = Date.now()

  await seedGrant({
    email: "burst@example.test",
    userId: "vex_burst",
    paidUntil: 0,
    checkedAt: now - 60_000,
  })

  const grant = await buyerInvite(db, "burst@example.test")
  const whopApi = whop(now - 60_000, now + 86_400_000)

  expect(grant).toBeDefined()

  const answers = await Promise.all([
    buyerGrantLive(env(), grant!, true, whopApi.send),
    buyerGrantLive(env(), grant!, true, whopApi.send),
    buyerGrantLive(env(), grant!, true, whopApi.send),
  ])

  expect(answers).toEqual([true, true, true])
  expect(whopApi.asked).toEqual(["/api/v1/memberships", "/api/v1/payments"])
})
