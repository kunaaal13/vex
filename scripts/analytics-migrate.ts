/**
 * Applies the analytics migrations to a PlanetScale branch, in order, recording each one in
 * `schema_migrations` so a second run does nothing.
 *
 *   ANALYTICS_DATABASE_URL=postgresql://… bun scripts/analytics-migrate.ts
 *
 * A dev branch's URL comes from `pscale role create <db> <branch> <name> --inherited-roles postgres`
 * (`database_url` in its `--format json` output). PlanetScale's production branch needs its own
 * role before a deploy can use this store.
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

await sql`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    applied_at bigint NOT NULL
  )`

const applied = new Set(
  (await sql`SELECT version FROM schema_migrations`).map((row: { version: string }) => row.version),
)

const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).toSorted()

for (const file of files) {
  if (applied.has(file)) continue

  const source = await readFile(new URL(file, MIGRATIONS), "utf8")
  const statements = source
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "")

  await sql.begin(async (tx) => {
    for (const statement of statements) await tx.unsafe(statement)

    await tx`INSERT INTO schema_migrations (version, applied_at) VALUES (${file}, ${Date.now()})`
  })

  console.log(`applied ${file}`)
}

await sql.close()
console.log(`${files.length} migrations, ${files.length - applied.size} applied now`)
