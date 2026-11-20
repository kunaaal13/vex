import { execFile } from "node:child_process"
import { dirname, join } from "node:path"
import { promisify } from "node:util"

import { D1_CAPACITY_BYTES } from "@vex/server/database/d1-capacity"
import { unstable_readConfig } from "wrangler"
import { z } from "zod"

// Provision ahead of the 75% runtime warning, leaving time for a controlled deployment.
const PREPARE_BYTES = D1_CAPACITY_BYTES * 0.6
const run = promisify(execFile)
const api = join(import.meta.dirname, "..")
const workloads = {
  history: {
    config: "wrangler.jsonc",
    variable: "USAGE_HISTORY_SHARDS",
    bindingPrefix: "USAGE_HISTORY_D1_",
    namePrefix: "vex-usage-history-",
    migrations: "../../packages/server/usage-archive/migrations",
    schema: "0000_usage-archive.sql",
    identity: "usage_archive_identity",
    table: "usage_history",
    extraTables: [],
    columns: [
      "month:TEXT:1:1",
      "subject:TEXT:1:2",
      "turns:INTEGER:1:0",
      "input_tokens:INTEGER:1:0",
      "output_tokens:INTEGER:1:0",
    ],
  },
  waitlist: {
    config: "../site/wrangler.toml",
    variable: "WAITLIST_SHARDS",
    bindingPrefix: "WAITLIST_D1_",
    namePrefix: "vex-waitlist-shard-",
    migrations: "shard-migrations",
    schema: "0001_waitlist.sql",
    identity: "waitlist_identity",
    table: "waitlist",
    extraTables: [],
    columns: [
      "email:TEXT:1:1",
      "created_at:INTEGER:1:0",
      "ip_address:TEXT:0:0",
      "bucket:INTEGER:1:0",
    ],
  },
  account: {
    config: "wrangler.jsonc",
    variable: "ACCOUNT_USAGE_SHARDS",
    bindingPrefix: "ACCOUNT_USAGE_D1_",
    namePrefix: "vex-account-usage-",
    migrations: "../../packages/server/account-shards/migrations",
    schema: "0000_account-usage.sql",
    identity: "account_usage_identity",
    table: "usage_months",
    extraTables: [
      "account_usage_owners",
      "user_limits",
      "whop_buyers",
      "account_usage_adjustments_applied",
      "usage_archive_subjects",
      "archived_usage_months",
      "usage_archive_catalog",
      "usage_archive_pending",
    ],
    columns: [
      "user_id:TEXT:1:1",
      "month:TEXT:1:2",
      "turns:INTEGER:1:0",
      "input_tokens:INTEGER:1:0",
      "output_tokens:INTEGER:1:0",
    ],
  },
}

type Workload = (typeof workloads)[keyof typeof workloads]
type WranglerCommand = (...args: string[]) => Promise<string>

const inventory = z.array(z.object({ name: z.string() }))
const metadata = z.object({
  name: z.string(),
  uuid: z.uuid(),
  database_size: z.int().nonnegative(),
})
const bindings = z.array(
  z.object({ binding: z.string(), database_name: z.string(), database_id: z.uuid().optional() }),
)
const probe = z.array(
  z.object({ results: z.tuple([z.object({ id: z.string().regex(/^[a-f0-9]{32}$/) })]) }),
)
const tableNames = z.array(z.object({ results: z.array(z.object({ name: z.string() })) }))
const columns = z.array(
  z.object({
    results: z.array(
      z.object({ name: z.string(), type: z.string(), notnull: z.number(), pk: z.number() }),
    ),
  }),
)

async function runWrangler(configPath: string, args: string[]) {
  const { stdout } = await run("wrangler", ["d1", ...args, "--config", configPath], {
    cwd: dirname(configPath),
    timeout: 60_000,
  }).catch(() => {
    throw new Error(`Wrangler d1 ${args[0]} failed. Check access and configuration.`)
  })

  return stdout
}

async function info(wrangler: WranglerCommand, name: string) {
  const entry = metadata.parse(JSON.parse(await wrangler("info", name, "--json")))

  if (entry.name !== name) throw new Error("Wrangler returned a different database.")

  return entry
}

async function prepare(wrangler: WranglerCommand, workload: Workload, name: string) {
  const existing = inventory.parse(JSON.parse(await wrangler("list", "--json")))

  if (!existing.some((database) => database.name === name)) {
    await wrangler("create", name, "--location", "apac", "--update-config=false")
  }

  const tables = await wrangler(
    "execute",
    name,
    "--remote",
    "--json",
    "--command",
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*'",
  )

  const permitted = new Set([
    workload.identity,
    workload.table,
    ...workload.extraTables,
    "sqlite_sequence",
    "d1_migrations",
  ])
  const [contents] = tableNames.parse(JSON.parse(tables))

  if (!contents || contents.results.some((table) => !permitted.has(table.name))) {
    throw new Error("The shard name is already used by a different database.")
  }

  // The schema preserves the original identity if setup is retried.
  await wrangler(
    "execute",
    name,
    "--remote",
    "--yes",
    "--json",
    "--file",
    join(dirname(join(api, workload.config)), workload.migrations, workload.schema),
  )

  const result = await wrangler(
    "execute",
    name,
    "--remote",
    "--json",
    "--command",
    `SELECT id FROM ${workload.identity} WHERE singleton = 1`,
  )

  probe.parse(JSON.parse(result))

  const [table] = columns.parse(
    JSON.parse(
      await wrangler(
        "execute",
        name,
        "--remote",
        "--json",
        "--command",
        `PRAGMA table_info(${workload.table})`,
      ),
    ),
  )
  const actual = table?.results.map(
    (column) => `${column.name}:${column.type}:${column.notnull}:${column.pk}`,
  )

  if (actual?.join(",") !== workload.columns.join(",")) throw new Error("The shard schema differs.")

  return info(wrangler, name)
}

async function main() {
  const [kind, ...options] = process.argv.slice(2)

  if (
    (kind !== "history" && kind !== "waitlist" && kind !== "account") ||
    options.some((option) => option !== "--apply" && option !== "--json") ||
    new Set(options).size !== options.length
  ) {
    throw new Error("Choose account, history or waitlist. Options: --apply and --json.")
  }

  const apply = options.includes("--apply")
  const json = options.includes("--json")
  const workload = workloads[kind]
  const configPath = join(api, workload.config)
  const call: WranglerCommand = (...args) => runWrangler(configPath, args)
  const config = unstable_readConfig({ config: configPath }, { useRedirectIfAvailable: false })
  const bound = bindings.parse(config.d1_databases)
  const schedule = z.string().optional().parse(config.vars[workload.variable])
  const names = schedule ? schedule.split(",") : []
  const sizes = await Promise.all(
    names.map(async (binding, index) => {
      const slot = String(index + 1).padStart(3, "0")
      const expectedName = `${workload.namePrefix}${slot}`
      const entry = bound.find((database) => database.binding === binding)

      if (binding !== `${workload.bindingPrefix}${slot}` || entry?.database_name !== expectedName) {
        throw new Error("Shard configuration must use consecutive stable slots.")
      }

      const database = await info(call, entry.database_name)

      if (database.uuid !== entry.database_id) {
        throw new Error("A configured shard database identity differs from Wrangler.")
      }

      return database
    }),
  )

  if (new Set(sizes.map(({ uuid }) => uuid)).size !== sizes.length) {
    throw new Error("Configured shard bindings must use distinct databases.")
  }

  const capacity = sizes.map(({ name, database_size }) => ({ name, bytes: database_size }))
  const available = sizes.some((entry) => entry.database_size < PREPARE_BYTES)

  if (available) {
    const result = { workload: kind, status: "ready", threshold_bytes: PREPARE_BYTES, capacity }

    if (json) console.log(JSON.stringify(result))
    else console.log("A configured shard has capacity.")

    return
  }

  const slot = String(names.length + 1).padStart(3, "0")
  const binding = `${workload.bindingPrefix}${slot}`
  const name = `${workload.namePrefix}${slot}`

  if (bound.some((database) => database.binding === binding || database.database_name === name)) {
    throw new Error("The next shard slot is already bound. Check the configured list.")
  }

  const shard = apply ? await prepare(call, workload, name) : null
  const result = {
    workload: kind,
    status: shard ? "prepared" : "plan",
    threshold_bytes: PREPARE_BYTES,
    capacity,
    binding: {
      binding,
      database_name: name,
      database_id: shard?.uuid ?? null,
      migrations_dir: workload.migrations,
    },
    variable: { name: workload.variable, value: [...names, binding].join(",") },
  }

  if (json) console.log(JSON.stringify(result))
  else console.log(JSON.stringify(result, null, 2))
}

try {
  await main()
} catch {
  console.error("Could not verify or prepare the shard. Check configuration and Wrangler access.")
  process.exitCode = 1
}
