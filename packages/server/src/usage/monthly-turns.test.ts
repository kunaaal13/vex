import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

import type { WhopSend } from "../entitlement/whop"
import {
  ACCESS_CACHE_MS,
  AccountAccess,
  addTokens,
  accountRefusal,
  claimTurn,
  isDisabled,
  listPeople,
  RENEW_URL,
  refusalText,
  refundTurn,
  setLimit,
} from "./monthly-turns"

const now = Date.UTC(2026, 10, 17)
const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "usage-test",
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
        env: { DB: { type: "d1", id: "usage-test" } },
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

  for (const migration of ["0000_init.sql", "0002_usage-caps.sql", "0007_whop-buyers.sql"]) {
    const source = await readFile(new URL(`../../migrations/${migration}`, import.meta.url), "utf8")

    for (const statement of source.split("--> statement-breakpoint")) {
      await db.prepare(statement).run()
    }
  }
})

afterAll(async () => {
  await mf.dispose()
})

async function createUser(id: string) {
  await db
    .prepare("INSERT INTO user (id, name, email) VALUES (?, ?, ?)")
    .bind(id, id, `${id}@example.com`)
    .run()
}

/** A Whop that cannot be reached. */
const whopOutage: WhopSend = () => Promise.reject(new Error("Whop is unreachable"))

/** A Whop that knows the buyer but holds no paid membership for them. */
const noPaidTerms: WhopSend = () =>
  Promise.resolve(
    new Response(JSON.stringify({ data: [], page_info: { has_next_page: false } }), {
      headers: { "Content-Type": "application/json" },
    }),
  )

test("concurrent claims cannot spend the same final monthly turn", async () => {
  const id = "last-turn"

  await createUser(id)
  await setLimit(db, id, { turnsPerMonth: 2 })
  expect(await claimTurn(db, id, now)).toBeNull()

  const results = await Promise.all(Array.from({ length: 20 }, () => claimTurn(db, id, now)))

  expect(results.filter((result) => result === null)).toHaveLength(1)
  expect(results.filter((result) => result !== null)).toEqual(
    Array.from({ length: 19 }, () => ({
      reason: "cap",
      cap: 2,
      used: 2,
      resetsAt: Date.UTC(2026, 11, 1),
    })),
  )
  expect((await listPeople(db, now)).find((person) => person.id === id)?.turns).toBe(2)
})

test("a refunded turn is not spent, and a month never counts below zero", async () => {
  const id = "refunded-turn"

  await createUser(id)
  await setLimit(db, id, { turnsPerMonth: 1 })
  expect(await claimTurn(db, id, now)).toBeNull()
  expect(await claimTurn(db, id, now)).not.toBeNull()

  await refundTurn(db, id, now)

  expect((await listPeople(db, now)).find((person) => person.id === id)?.turns).toBe(0)

  // The turn the refusal gave back can be claimed again, which is the point of the refund.
  expect(await claimTurn(db, id, now)).toBeNull()

  await refundTurn(db, id, now)
  await refundTurn(db, id, now)

  expect((await listPeople(db, now)).find((person) => person.id === id)?.turns).toBe(0)
})

test("concurrent first claims create only the allowed monthly usage", async () => {
  const id = "first-turn"

  await createUser(id)
  await setLimit(db, id, { turnsPerMonth: 3 })

  const results = await Promise.all(Array.from({ length: 20 }, () => claimTurn(db, id, now)))

  expect(results.filter((result) => result === null)).toHaveLength(3)
  expect((await listPeople(db, now)).find((person) => person.id === id)?.turns).toBe(3)
})

test("zero caps and disabled accounts refuse concurrent claims without counting turns", async () => {
  for (const disabled of [false, true]) {
    const id = `refused-${disabled}`

    await createUser(id)
    await setLimit(db, id, { turnsPerMonth: 0, disabled })

    const results = await Promise.all(Array.from({ length: 10 }, () => claimTurn(db, id, now)))
    const refusal = disabled
      ? { reason: "disabled" as const }
      : { reason: "cap" as const, cap: 0, used: 0, resetsAt: Date.UTC(2026, 11, 1) }

    expect(results).toEqual(Array.from({ length: 10 }, () => refusal))
    expect((await listPeople(db, now)).find((person) => person.id === id)?.turns).toBe(0)
  }
})

test("missing and null limits allow every concurrent turn", async () => {
  for (const hasLimit of [false, true]) {
    const id = `unlimited-${hasLimit}`

    await createUser(id)

    if (hasLimit) await setLimit(db, id, { turnsPerMonth: null })

    const results = await Promise.all(Array.from({ length: 20 }, () => claimTurn(db, id, now)))

    expect(results).toEqual(Array.from({ length: 20 }, () => null))
    expect((await listPeople(db, now)).find((person) => person.id === id)?.turns).toBe(20)
  }
})

test("token updates do not bypass caps or lose tokens during concurrent claims", async () => {
  const id = "tokens"

  await createUser(id)
  await setLimit(db, id, { turnsPerMonth: 1 })
  await addTokens(db, id, now, { input: 7, output: 3 })

  const results = await Promise.all([
    ...Array.from({ length: 20 }, () => claimTurn(db, id, now)),
    addTokens(db, id, now, { input: 11, output: 5 }),
  ])

  expect(results.filter((result) => result === null)).toHaveLength(1)
  expect((await listPeople(db, now)).find((person) => person.id === id)).toMatchObject({
    turns: 1,
    inputTokens: 18,
    outputTokens: 8,
  })
})

test("monthly allowances are isolated by user and UTC month", async () => {
  const id = "month-boundary"
  const other = "other-user"
  const nextMonth = Date.UTC(2026, 11, 1)

  await createUser(id)
  await createUser(other)
  await setLimit(db, id, { turnsPerMonth: 1 })
  await setLimit(db, other, { turnsPerMonth: 1 })
  expect(await claimTurn(db, id, now)).toBeNull()

  const results = await Promise.all([
    claimTurn(db, id, now),
    claimTurn(db, id, nextMonth),
    claimTurn(db, other, now),
  ])

  expect(results).toEqual([
    { reason: "cap" as const, cap: 1, used: 1, resetsAt: nextMonth },
    null,
    null,
  ])
})

test("a billing outage keeps a paid term and an ended term still locks the account", async () => {
  const id = "outage-buyer"
  const paidUntil = Date.now() + 30 * 86_400_000
  const stale = Date.now() - 60_000

  await createUser(id)
  await db
    .prepare(
      "INSERT INTO whop_buyers (email, member_id, user_id, paid_until, checked_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(`${id}@example.com`, `mem_${id}`, id, paidUntil, stale)
    .run()

  const env = { DB: db, WHOP_API_KEY: "apik_test", WHOP_PLAN_ID: "plan_test" }

  expect(await isDisabled(env, id, whopOutage)).toBe(false)
  expect(await isDisabled(env, id, noPaidTerms)).toBe(true)
})

test("a Whop outage refuses on the stored term without claiming a lapse", async () => {
  const id = "outage-lapsed"
  const endedAt = now - 3 * 86_400_000

  await buyer(id, endedAt, now - 60_000)

  const env = { DB: db, WHOP_API_KEY: "apik_test", WHOP_PLAN_ID: "plan_test" }

  // Whop cannot answer, so the stored paid boundary still applies.
  expect(await accountRefusal(env, id, now, whopOutage)).toEqual({ reason: "billing", endedAt })

  const refused = await claimTurn(db, id, now)

  expect(refused).toEqual({ reason: "billing", endedAt })

  if (refused?.reason !== "billing") throw new Error("Expected a billing refusal")

  expect(refusalText(refused)).toContain(
    "Your Vex subscription's paid term ended on November 14, 2026.",
  )
  expect(refusalText(refused)).not.toContain("Your Vex subscription ended")
})

test("one object reuses an allowed verdict briefly and never a refused one", async () => {
  const id = "cached-access"
  const start = Date.now()

  await createUser(id)

  const access = new AccountAccess({ DB: db }, id)

  expect(await access.disabled(start)).toBe(false)

  await setLimit(db, id, { disabled: true })
  expect(await access.disabled(start + ACCESS_CACHE_MS - 1)).toBe(false)
  expect(await access.disabled(start + ACCESS_CACHE_MS)).toBe(true)

  await setLimit(db, id, { disabled: false })
  expect(await access.disabled(start + ACCESS_CACHE_MS + 1)).toBe(false)
})

test("a failed check holds the account open once without remembering it as allowed", async () => {
  const id = "failed-access"
  const at = Date.now()

  await createUser(id)
  await setLimit(db, id, { disabled: true })

  const broken: D1Database = {
    prepare: (query) => db.prepare(query),
    batch: () => Promise.reject(new Error("D1 unavailable")),
    exec: (query) => db.exec(query),
    withSession: (constraint) => db.withSession(constraint),
    dump: () => db.dump(),
  }
  const env = { DB: broken }
  const access = new AccountAccess(env, id)

  expect(await access.disabled(at)).toBe(false)

  env.DB = db
  expect(await access.disabled(at + 1)).toBe(true)
})

async function buyer(id: string, paidUntil: number, checkedAt: number) {
  await createUser(id)
  await db
    .prepare(
      "INSERT INTO whop_buyers (email, member_id, user_id, paid_until, checked_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(`${id}@example.com`, `mem_${id}`, id, paidUntil, checkedAt)
    .run()
}

test("an ended purchase is refused as billing, not as an account the owner turned off", async () => {
  const id = "lapsed-buyer"
  const endedAt = now - 3 * 86_400_000

  await buyer(id, endedAt, now - 60_000)

  expect(await claimTurn(db, id, now)).toEqual({ reason: "billing", endedAt })
  expect((await listPeople(db, now)).find((person) => person.id === id)?.turns).toBe(0)
})

test("an owner's own switch still reads as disabled when a purchase also ended", async () => {
  const id = "lapsed-and-off"

  await buyer(id, now - 1000, now - 60_000)
  await setLimit(db, id, { disabled: true })

  expect(await claimTurn(db, id, now)).toEqual({ reason: "disabled" })
})

test("the billing refusal names the renewal, never the owner", () => {
  const dated = refusalText({ reason: "billing", endedAt: Date.UTC(2026, 10, 3) })
  const undated = refusalText({ reason: "billing", endedAt: null })

  expect(dated).toContain("Your Vex subscription's paid term ended on November 3, 2026.")
  expect(undated).toContain("Your Vex subscription has no paid term on record.")
  expect(dated).toContain(RENEW_URL)
  expect(undated).toContain(RENEW_URL)
  expect(dated).not.toContain("owner")
})

test("accountRefusal says why before anything is counted", async () => {
  const live = "refusal-live"
  const lapsed = "refusal-lapsed"

  await buyer(live, Date.now() + 30 * 86_400_000, Date.now())
  await buyer(lapsed, 0, 0)

  const env = { DB: db, WHOP_API_KEY: "apik_test", WHOP_PLAN_ID: "plan_test" }

  expect(await accountRefusal(env, live, Date.now(), noPaidTerms)).toBeNull()
  // Whop recorded no paid term at all, so there is no end date to name.
  expect(await accountRefusal(env, lapsed, Date.now(), noPaidTerms)).toEqual({
    reason: "billing",
    endedAt: null,
  })
})

test("a turned-off account is refused without asking Whop", async () => {
  const id = "disabled-no-whop"

  await buyer(id, Date.now() + 30 * 86_400_000, Date.now())
  await setLimit(db, id, { disabled: true })

  const asked: string[] = []
  const send: WhopSend = () => {
    asked.push("asked")

    return Promise.reject(new Error("Whop is unreachable"))
  }

  const env = { DB: db, WHOP_API_KEY: "apik_test", WHOP_PLAN_ID: "plan_test" }

  expect(await accountRefusal(env, id, Date.now(), send)).toEqual({ reason: "disabled" })
  expect(asked).toHaveLength(0)
})

test("a later account check sees a disablement", async () => {
  const id = "turn-verdict"

  await createUser(id)

  const env = { DB: db }

  expect(await accountRefusal(env, id)).toBeNull()

  await setLimit(db, id, { disabled: true })

  expect(await accountRefusal(env, id)).toEqual({ reason: "disabled" })
})
