// @ts-expect-error bun:test is provided by the test runtime, not the Worker tsconfig.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

import { addTokens, claimTurn, listPeople, setLimit } from "./usage"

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

beforeAll(async () => {
  db = await mf.getD1Database("DB")

  for (const migration of ["0000_init.sql", "0002_usage-caps.sql"]) {
    const source = await readFile(
      new URL(`../../database/migrations/${migration}`, import.meta.url),
      "utf8",
    )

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
      ? { reason: "disabled" }
      : { reason: "cap", cap: 0, used: 0, resetsAt: Date.UTC(2026, 11, 1) }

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

  expect(results).toEqual([{ reason: "cap", cap: 1, used: 1, resetsAt: nextMonth }, null, null])
})
