import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

import { WELCOME_CAPS, WELCOME_WINDOW_MS, recordWelcomeAttempt } from "./welcome-limit"

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "welcome-limit-test",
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
        env: { DB: { type: "d1", id: "welcome-limit-test" } },
      },
    },
  ],
})
let db: D1Database

beforeAll(async () => {
  db = await mf.getD1Database("DB")

  const source = await readFile(
    new URL("../../migrations/0006_welcome-attempts.sql", import.meta.url),
    "utf8",
  )

  for (const statement of source.split("--> statement-breakpoint"))
    await db.prepare(statement).run()
})

afterAll(() => mf.dispose())

const attempt = (email: string, caller: string | null, now: number) =>
  recordWelcomeAttempt(db, { caller, email }, now)

test("attempts under the cap go through", async () => {
  const now = Date.UTC(2026, 10, 18)

  expect(await attempt("first@example.test", "203.0.113.1", now)).toBeNull()
  expect(await attempt("first@example.test", "203.0.113.1", now)).toBeNull()
})

test("one address over its cap is refused, whatever the caller", async () => {
  const now = Date.UTC(2026, 10, 18, 1)
  const answers = []

  for (let index = 0; index <= WELCOME_CAPS.address; index += 1) {
    answers.push(await attempt("busy@example.test", `198.51.100.${index}`, now))
  }

  expect(answers.slice(0, WELCOME_CAPS.address).every((answer) => answer === null)).toBe(true)
  expect(answers.at(-1)).toBe("address")
})

test("one caller over its cap is refused across every address it tries", async () => {
  const now = Date.UTC(2026, 10, 18, 2)
  const answers = []

  for (let index = 0; index <= WELCOME_CAPS.caller; index += 1) {
    answers.push(await attempt(`stranger${index}@example.test`, "192.0.2.7", now))
  }

  expect(answers.slice(0, WELCOME_CAPS.caller).every((answer) => answer === null)).toBe(true)
  expect(answers.at(-1)).toBe("caller")
})

test("the window forgets an attempt once it is an hour old", async () => {
  const now = Date.UTC(2026, 10, 18, 3)

  for (let index = 0; index < WELCOME_CAPS.caller; index += 1) {
    expect(await attempt(`old${index}@example.test`, "192.0.2.9", now)).toBeNull()
  }

  expect(await attempt("old@example.test", "192.0.2.9", now + WELCOME_WINDOW_MS)).toBeNull()
})

test("a caller without an address is capped by address alone", async () => {
  const now = Date.UTC(2026, 10, 18, 4)

  for (let index = 0; index < WELCOME_CAPS.caller + 1; index += 1) {
    expect(await attempt(`noaddress${index}@example.test`, null, now)).toBeNull()
  }
})
