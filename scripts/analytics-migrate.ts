/**
 * Applies the analytics migrations to a PlanetScale branch, in order, recording each one in
 * `schema_migrations` so a second run does nothing.
 *
 *   ANALYTICS_DATABASE_URL=postgresql://… bun scripts/analytics-migrate.ts
 *
 * A dev branch's URL comes from `pscale role create <db> <branch> <name> --inherited-roles postgres
 * --format json`, whose output carries the parts rather than a `database_url`:
 * `postgresql://<username>:<password>@<host>:5432/<database>` from the role's username
 * (`<role>.<branch_id>`), its `pscale_pw_…` password, the branch host (`….horizon.psdb.cloud`) and
 * the database name. PlanetScale's production branch needs its own role before a deploy can use
 * this store.
 */
import { readdir, readFile } from "node:fs/promises"
import { URL } from "node:url"

import { SQL } from "bun"

const MIGRATIONS = new URL("../packages/server/analytics/migrations/", import.meta.url)

const url = process.env.ANALYTICS_DATABASE_URL?.trim()

if (!url) {
  console.error("Set ANALYTICS_DATABASE_URL to the branch's postgresql:// URL.")
  process.exit(1)
}

const sql = new SQL({ url, max: 1 })

/** One number, used nowhere else: two runs started together serialise on it instead of colliding. */
const MIGRATION_LOCK = 72_700_001

await sql`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    applied_at bigint NOT NULL
  )`

// The lock is session level, so a second run waits here rather than reading `schema_migrations`
// before the first has committed and then failing on CREATE TABLE. It releases on close.
await sql`SELECT pg_advisory_lock(${MIGRATION_LOCK}::bigint)`

let applied = 0

try {
  const recorded = new Set(
    (await sql`SELECT version FROM schema_migrations`).map(
      (row: { version: string }) => row.version,
    ),
  )
  const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).toSorted()

  for (const file of files) {
    if (recorded.has(file)) continue

    const source = await readFile(new URL(file, MIGRATIONS), "utf8")
    const statements = source
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "")

    await sql.begin(async (tx) => {
      for (const statement of statements) await tx.unsafe(statement)

      await tx`INSERT INTO schema_migrations (version, applied_at) VALUES (${file}, ${Date.now()})`
    })

    applied += 1
    console.log(`applied ${file}`)
  }

  console.log(`${files.length} migrations, ${applied} applied now`)
} finally {
  await sql`SELECT pg_advisory_unlock(${MIGRATION_LOCK}::bigint)`
  await sql.close()
}
