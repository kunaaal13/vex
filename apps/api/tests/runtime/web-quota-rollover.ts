import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

import { readD1Capacity } from "@vex/server/database/d1-capacity"
import { claimPlatformWebRequest } from "@vex/server/usage/platform-web"
import {
  QUOTA_ACTIVATION_TABLE,
  quotaActivation,
  quotaFence,
} from "@vex/server/usage/platform-web-fences"
import {
  latestWebQuotaCutover,
  platformWebUsageBinding,
} from "@vex/server/usage/platform-web-shards"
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

    assert.ok((await readD1Capacity(DB)) > 0)
    assert.ok((await readD1Capacity(next)) > 0)

    await next.prepare(QUOTA_ACTIVATION_TABLE).run()

    for (const [database, kind] of [
      [DB, "end"],
      [next, "start"],
    ] as const) {
      const triggers = quotaFence(kind, "2027-01")

      await database.batch(triggers.map(({ install }) => database.prepare(install)))
      await database.batch(triggers.map(({ install }) => database.prepare(install)))

      for (const { name, definition } of triggers) {
        const stored = await database
          .prepare("SELECT sql FROM sqlite_master WHERE name = ?")
          .bind(name)
          .first("sql")

        assert.equal(stored, definition)
      }
    }

    const env = {
      DB,
      WEB_USAGE_D1_202701: next,
      PLATFORM_WEB_USAGE_SHARDS: "2027-01",
    }
    const boundary = Date.UTC(2027, 0, 1)
    const cutover = latestWebQuotaCutover(env.PLATFORM_WEB_USAGE_SHARDS)

    assert.equal(
      cutover.sourceBinding,
      platformWebUsageBinding(boundary - 1, env.PLATFORM_WEB_USAGE_SHARDS),
    )
    assert.equal(
      cutover.destinationBinding,
      platformWebUsageBinding(boundary, env.PLATFORM_WEB_USAGE_SHARDS),
    )

    await assert.rejects(
      claimPlatformWebRequest(env, "unarmed", "exa-fetch", boundary),
      /Quota period belongs to another database/,
    )
    // An interrupted arm after source fencing must be recoverable past midnight.
    await assert.rejects(
      claimPlatformWebRequest({ DB }, "interrupted-old-worker", "exa-fetch", boundary),
      /Quota period belongs to another database/,
    )
    await next.prepare(quotaActivation("2027-01")).run()
    await next.prepare(quotaActivation("2027-01")).run()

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
    await assert.rejects(
      claimPlatformWebRequest({ DB }, "old-worker", "exa-fetch", boundary),
      /Quota period belongs to another database/,
    )
    await assert.rejects(
      claimPlatformWebRequest({ DB: next }, "early-worker", "exa-fetch", boundary - 1),
      /Quota period belongs to another database/,
    )
    await assert.rejects(
      DB.prepare("UPDATE platform_web_usage SET period = '2027-01' WHERE pool = 'exa'").run(),
      /Quota period belongs to another database/,
    )
    await assert.rejects(
      next
        .prepare("INSERT INTO platform_web_usage VALUES ('exa', '2027-1', 'malformed-period', 1)")
        .run(),
      /Quota period belongs to another database/,
    )
    assert.equal(
      await DB.prepare("SELECT COUNT(*) FROM platform_web_usage WHERE period = '2027-01'").first(
        "COUNT(*)",
      ),
      0,
    )
    console.log(
      "PASS quota rollover preserves admission and rejects stale writes on both databases",
    )
  } finally {
    await mf.dispose()
  }
}
