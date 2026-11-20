import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"

import { errorMessage } from "@vex/core/shared/errors"
import { platformWebUsageBinding } from "@vex/server/usage/platform-web-shards"
import { unstable_readConfig } from "wrangler"
import { z } from "zod"

const run = promisify(execFile)
const api = join(import.meta.dirname, "..")
const configPath = join(api, "wrangler.jsonc")
const capacityThresholdBytes = 7_500_000_000
const rolloutLeadMs = 2 * 24 * 60 * 60 * 1_000
const Metadata = z.object({
  name: z.string(),
  uuid: z.uuid(),
  database_size: z.number().int().nonnegative(),
})
const Databases = z.array(Metadata.pick({ name: true }))
const Bindings = z.array(z.object({ binding: z.string(), database_name: z.string() }))
const Columns = z.array(
  z.object({
    results: z.array(
      z.object({ name: z.string(), type: z.string(), notnull: z.number(), pk: z.number() }),
    ),
  }),
)

async function wrangler(...args: string[]): Promise<string> {
  const { stdout } = await run("wrangler", ["d1", ...args, "--config", configPath], {
    cwd: api,
    timeout: 60_000,
  }).catch(() => {
    throw new Error(`Wrangler d1 ${args[0]} failed. Check access and configuration.`)
  })

  return stdout
}

async function info(name: string) {
  const metadata = Metadata.parse(JSON.parse(await wrangler("info", name, "--json")))

  if (metadata.name !== name) throw new Error("Wrangler returned a different database.")

  return metadata
}

async function prepare(name: string) {
  const existing = Databases.parse(JSON.parse(await wrangler("list", "--json")))

  if (!existing.some((database) => database.name === name)) {
    await wrangler("create", name, "--location", "apac", "--update-config=false")
  }

  const migration = await readFile(
    join(api, "../../packages/server/migrations/0009_platform-web-usage.sql"),
    "utf8",
  )

  // The same schema as core. The create can be repeated after an interrupted setup.
  await wrangler(
    "execute",
    name,
    "--remote",
    "--yes",
    "--json",
    "--command",
    migration.replace("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS "),
  )
  const [schema] = Columns.parse(
    JSON.parse(
      await wrangler(
        "execute",
        name,
        "--remote",
        "--json",
        "--command",
        "PRAGMA table_info(platform_web_usage)",
      ),
    ),
  )
  const expected = ["pool:TEXT:1:1", "period:TEXT:1:2", "user_id:TEXT:1:3", "units:INTEGER:1:0"]
  const columns = schema?.results.map(
    (column) => `${column.name}:${column.type}:${column.notnull}:${column.pk}`,
  )

  if (columns?.join(",") !== expected.join(","))
    throw new Error("The new quota schema differs from core.")

  return info(name)
}

async function main() {
  const args = process.argv.slice(2)

  if (args.length !== 0 && (args.length !== 1 || args[0] !== "--apply")) {
    throw new Error("Run d1-web-rollover.ts with no arguments to plan, or --apply to prepare.")
  }

  const { d1_databases, vars } = unstable_readConfig(
    { config: configPath },
    { useRedirectIfAvailable: false },
  )
  const schedule = z.string().optional().parse(vars.PLATFORM_WEB_USAGE_SHARDS)
  const bindings = Bindings.parse(d1_databases)
  const now = Date.now()
  const active = platformWebUsageBinding(now, schedule)
  const next = schedule?.split(",").at(-1)
  const currentMonth = new Date(now).toISOString().slice(0, 7)
  const database = bindings.find((entry) => entry.binding === active)?.database_name

  if (!database) throw new Error("The active web quota database is missing from Wrangler config.")

  const { database_size } = await info(database)

  console.log(`${database}: ${database_size} bytes`)

  if (next && next > currentMonth) {
    const pending = platformWebUsageBinding(Date.parse(`${next}-01T00:00:00Z`), schedule)

    if (!bindings.some((entry) => entry.binding === pending)) {
      throw new Error("The scheduled web quota binding is missing from Wrangler config.")
    }

    console.log(`A rollover is already scheduled for ${next}-01 UTC.`)

    return
  }

  if (database_size < capacityThresholdBytes) {
    console.log("Below the 75% capacity threshold. No rollover is needed.")

    return
  }

  const lead = new Date(now + rolloutLeadMs)
  const start = new Date(Date.UTC(lead.getUTCFullYear(), lead.getUTCMonth() + 1, 1))
  const month = start.toISOString().slice(0, 7)
  const name = `vex-web-usage-${month}`
  const nextSchedule = schedule ? `${schedule},${month}` : month
  const binding = platformWebUsageBinding(start.getTime(), nextSchedule)

  console.log(`Prepare ${name} for ${start.toISOString()} as ${binding}.`)

  if (args[0] !== "--apply") {
    console.log("Dry run. Run with --apply to create the database and verify its schema.")

    return
  }

  const shard = await prepare(name)

  console.log(
    "Add this D1 binding and activation schedule to apps/api/wrangler.jsonc, then deploy before activation:",
  )
  console.log(JSON.stringify({ binding, database_name: name, database_id: shard.uuid }, null, 2))
  console.log(`"PLATFORM_WEB_USAGE_SHARDS": "${nextSchedule}"`)
}

try {
  await main()
} catch (cause) {
  console.error(errorMessage(cause, "Could not verify or prepare the quota database."))
  process.exitCode = 1
}
