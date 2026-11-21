import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

import { prunePlatformWebUsage } from "./platform-web"

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "platform-web-test",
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
        env: { DB: { type: "d1", id: "platform-web-test" } },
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
    new URL("../../migrations/0009_platform-web-usage.sql", import.meta.url),
    "utf8",
  )

  await db.prepare(source).run()
})

afterAll(() => mf.dispose())

test("quota rows older than the previous month are pruned, current ones kept", async () => {
  const periods = ["2026-08", "2026-09-30", "2026-10", "2026-10-01", "2026-11", "2026-11-21"]

  for (const period of periods) {
    await db
      .prepare("INSERT INTO platform_web_usage (pool, period, user_id, units) VALUES (?, ?, ?, 1)")
      .bind("exa", period, "user_1")
      .run()
  }

  expect(await prunePlatformWebUsage({ DB: db }, Date.UTC(2026, 10, 21))).toBe(2)

  const { results } = await db
    .prepare("SELECT period FROM platform_web_usage ORDER BY period")
    .all<{ period: string }>()

  expect(results.map((row) => row.period)).toEqual([
    "2026-10",
    "2026-10-01",
    "2026-11",
    "2026-11-21",
  ])
})
