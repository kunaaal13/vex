import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

import { WELCOME_CAPS, WELCOME_WINDOW_MS, recordWelcomeAttempt } from "./welcome-limit"

const CAPS = { address: 2, caller: 3 } as const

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

/** How long a hook here may take to boot local workerd and apply the file's migrations. */
const WORKER_RUNTIME_TIMEOUT_MS = 60_000

setDefaultTimeout(WORKER_RUNTIME_TIMEOUT_MS)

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

const attempt = (
  email: string,
  caller: string | null,
  now: number,
  caps: Record<"address" | "caller", number> = CAPS,
) => recordWelcomeAttempt(db, { caps, caller, email, secret: "welcome-limit-test-secret" }, now)

test("the caps production runs with are the ones the page documents", () => {
  expect(WELCOME_CAPS).toEqual({ address: 10, caller: 30 })
})

test("attempts under the cap go through", async () => {
  const now = Date.UTC(2026, 10, 18)

  expect(await attempt("first@example.test", "203.0.113.1", now)).toBeNull()
  expect(await attempt("first@example.test", "203.0.113.1", now)).toBeNull()
})

test("one address over its cap is refused, whatever the caller", async () => {
  const now = Date.UTC(2026, 10, 18, 1)

  await attempt("busy@example.test", "198.51.100.1", now)
  await attempt("busy@example.test", "198.51.100.2", now)

  expect(await attempt("busy@example.test", "198.51.100.3", now)).toBe("address")
})

test("one caller over its cap is refused across every address it tries", async () => {
  const now = Date.UTC(2026, 10, 18, 2)

  await attempt("first-stranger@example.test", "192.0.2.7", now)
  await attempt("second-stranger@example.test", "192.0.2.7", now)
  await attempt("third-stranger@example.test", "192.0.2.7", now)

  expect(await attempt("fourth-stranger@example.test", "192.0.2.7", now)).toBe("caller")
})

test("the window forgets an attempt once it is an hour old", async () => {
  const now = Date.UTC(2026, 10, 18, 3)

  await attempt("old@example.test", "192.0.2.9", now)
  await attempt("old@example.test", "192.0.2.9", now)

  expect(await attempt("old@example.test", "192.0.2.9", now + WELCOME_WINDOW_MS)).toBeNull()
})

test("a request with no caller address is capped by its address alone", async () => {
  const now = Date.UTC(2026, 10, 18, 4)
  const caps = { address: 10, caller: 1 }
  const answers = []

  for (const email of ["a", "b", "c", "d"]) {
    answers.push(await attempt(`${email}@example.test`, null, now, caps))
  }

  expect(answers).toEqual([null, null, null, null])
})
