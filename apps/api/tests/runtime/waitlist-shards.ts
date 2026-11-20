import assert from "node:assert/strict"
import { join } from "node:path"

import { Miniflare } from "miniflare"

import { emailBucket, moveWaitlistBucket } from "../../../site/worker/waitlist-storage"

const site = join(import.meta.dir, "../../../site")
const name = "waitlist-shards"

async function applySchema(database: D1Database, path: string) {
  const sql = await Bun.file(join(site, path)).text()

  for (const statement of sql.split("--> statement-breakpoint")) {
    await database.prepare(statement).run()
  }
}

/** Runs public signups through the actual site Worker while a D1 bucket migration is interrupted. */
export async function checkWaitlistShards() {
  const built = await Bun.build({ entrypoints: [join(site, "worker/index.ts")], target: "browser" })
  const bundle = built.outputs[0]

  if (!bundle) throw new Error("The waitlist Worker did not build.")

  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name,
          compatibilityDate: "2026-08-01",
          manifest: {
            mainModule: "index.js",
            modules: { "index.js": { type: "esm", contents: await bundle.text() } },
          },
          env: {
            DB: { type: "d1", id: "waitlist-core" },
            WAITLIST_D1_001: { type: "d1", id: "waitlist-shard" },
            WAITLIST_SHARDS: { type: "text", value: "WAITLIST_D1_001" },
            WAITLIST_LIMITER: {
              type: "rate-limit",
              namespace: "101",
              simple: { limit: 10, period: 60 },
            },
          },
        },
      },
    ],
  })

  try {
    const DB = await mf.getD1Database("DB", name)
    const shard = await mf.getD1Database("WAITLIST_D1_001", name)

    await applySchema(DB, "migrations/0001_waitlist.sql")
    await applySchema(DB, "migrations/0002_ip.sql")

    const email = "early@example.test"

    await DB.prepare("INSERT INTO waitlist VALUES (?, 1, NULL)").bind(email).run()
    await applySchema(DB, "migrations/0003_waitlist-shards.sql")
    await applySchema(shard, "shard-migrations/0001_waitlist.sql")

    const bucket = await emailBucket(email)
    const worker = await mf.getWorker(name)
    const env = { DB, WAITLIST_SHARDS: "WAITLIST_D1_001", WAITLIST_D1_001: shard }
    const signup = async (address: string) => {
      const response = await worker.fetch("https://tryvex.cc/api/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ email: address }),
      })

      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { ok: true })
    }

    await shard.prepare("INSERT INTO waitlist VALUES (?, 2, NULL, ?)").bind(email, bucket).run()
    await assert.rejects(moveWaitlistBucket(env, 0), /copy differs/)
    assert.equal(await DB.prepare("SELECT state FROM waitlist_routes").first("state"), "moving")
    assert.equal(
      await DB.prepare("SELECT created_at FROM waitlist WHERE email = ?")
        .bind(email)
        .first("created_at"),
      1,
    )
    await assert.rejects(
      DB.prepare(
        "INSERT OR IGNORE INTO waitlist (email, created_at) VALUES ('stale@example.test', 1)",
      ).run(),
      /Waitlist bucket has moved/,
    )

    const newEmail = "moving-28@example.test"

    assert.equal(await emailBucket(newEmail), bucket)
    await signup(" EARLY@EXAMPLE.TEST ")
    await signup(newEmail)
    await signup(newEmail)
    assert.equal(
      await shard
        .prepare("SELECT COUNT(*) AS n FROM waitlist WHERE email = ?")
        .bind(newEmail)
        .first("n"),
      1,
    )
    await shard.prepare("UPDATE waitlist SET created_at = 1 WHERE email = ?").bind(email).run()

    const report = await worker.scheduled({ cron: "37 3 * * *" })

    assert.equal(report.outcome, "ok")
    assert.equal(await DB.prepare("SELECT state FROM waitlist_routes").first("state"), "moving")

    const recovered = await worker.scheduled({ cron: "*/15 * * * *" })

    assert.equal(recovered.outcome, "ok")
    assert.equal(await DB.prepare("SELECT state FROM waitlist_routes").first("state"), "active")
    assert.equal(await DB.prepare("SELECT COUNT(*) AS n FROM waitlist").first("n"), 0)
    await signup(email)
    assert.equal(await shard.prepare("SELECT COUNT(*) AS n FROM waitlist").first("n"), 2)
    assert.equal(
      await shard
        .prepare("SELECT created_at FROM waitlist WHERE email = ?")
        .bind(email)
        .first("created_at"),
      1,
    )
    console.log(
      "PASS waitlist signup and retries during and after an interrupted D1 bucket migration",
    )
  } finally {
    await mf.dispose()
  }
}
