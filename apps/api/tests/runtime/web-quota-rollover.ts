import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

import { claimPlatformWebRequest } from "@vex/server/usage/platform-web"
import { Miniflare } from "miniflare"

/** Exercise the quota handoff and atomic admission against two real local D1 bindings. */
export async function checkWebQuotaRollover() {
  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: "web-quota-rollover",
          compatibilityDate: "2026-11-04",
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents: 'export default { fetch: () => new Response("ok") }',
              },
            },
          },
          env: {
            DB: { type: "d1", id: "legacy-web-quota" },
            WEB_USAGE_D1_202701: { type: "d1", id: "next-web-quota" },
          },
        },
      },
    ],
  })

  try {
    const DB = await mf.getD1Database("DB")
    const next = await mf.getD1Database("WEB_USAGE_D1_202701")
    const schema = await readFile(
      new URL(
        "../../../../packages/server/migrations/0009_platform-web-usage.sql",
        import.meta.url,
      ),
      "utf8",
    )

    for (const database of [DB, next]) await database.prepare(schema).run()

    const env = {
      DB,
      WEB_USAGE_D1_202701: next,
      PLATFORM_WEB_USAGE_SHARDS: "2027-01",
    }
    const boundary = Date.UTC(2027, 0, 1)

    await DB.prepare(
      "INSERT INTO platform_web_usage VALUES ('exa', '2026-12', 'prior', 9999000)",
    ).run()
    assert.equal(await claimPlatformWebRequest(env, "before", "exa-fetch", boundary - 1), true)
    assert.equal(await claimPlatformWebRequest(env, "second", "exa-fetch", boundary - 1), false)
    assert.equal(
      await claimPlatformWebRequest(env, "before", "tinyfish-search", boundary - 1),
      true,
    )
    assert.equal(await claimPlatformWebRequest(env, "after", "tinyfish-search", boundary), true)

    await next
      .prepare("INSERT INTO platform_web_usage VALUES ('exa', '2027-01', 'prior', 9999000)")
      .run()
    const concurrent = await Promise.all([
      claimPlatformWebRequest(env, "first", "exa-fetch", boundary),
      claimPlatformWebRequest(env, "second", "exa-fetch", boundary),
    ])

    assert.equal(concurrent.filter(Boolean).length, 1)
    assert.equal(
      await next
        .prepare("SELECT period FROM platform_web_usage WHERE pool = 'tinyfish-search'")
        .first("period"),
      "2027-01-01",
    )
    assert.equal(
      await DB.prepare(
        "SELECT period FROM platform_web_usage WHERE pool = 'tinyfish-search'",
      ).first("period"),
      "2026-12-31",
    )
    await assert.rejects(
      claimPlatformWebRequest(
        { DB, PLATFORM_WEB_USAGE_SHARDS: "2027-01" },
        "after",
        "exa-fetch",
        boundary,
      ),
      /active web quota database is unavailable/,
    )
    assert.equal(
      await DB.prepare("SELECT COUNT(*) FROM platform_web_usage WHERE period = '2027-01'").first(
        "COUNT(*)",
      ),
      0,
    )
    console.log("PASS provider quotas stay atomic and move only at the UTC month boundary")
  } finally {
    await mf.dispose()
  }
}
