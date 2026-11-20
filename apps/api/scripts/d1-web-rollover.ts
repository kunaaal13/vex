import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"

import { errorMessage } from "@vex/core/shared/errors"
import { D1_CAPACITY_BYTES } from "@vex/server/database/d1-capacity"
import {
  QUOTA_ACTIVATION_TABLE,
  quotaActivation,
  quotaFence,
} from "@vex/server/usage/platform-web-fences"
import {
  latestWebQuotaCutover,
  platformWebUsageBinding,
  platformWebUsageShards,
} from "@vex/server/usage/platform-web-shards"
import { unstable_readConfig } from "wrangler"
import { z } from "zod"

const run = promisify(execFile)
const api = join(import.meta.dirname, "..")
const configPath = join(api, "wrangler.jsonc")
const rolloutLeadMs = 2 * 24 * 60 * 60 * 1_000
const prepareBytes = D1_CAPACITY_BYTES * 0.6
const Metadata = z.object({
  name: z.string(),
  uuid: z.uuid(),
  database_size: z.number().int().nonnegative(),
})
const Databases = z.array(Metadata.pick({ name: true }))
const Bindings = z.array(z.object({ binding: z.string(), database_name: z.string() }))
const TableRows = z.array(z.object({ results: z.array(z.object({ name: z.string() })) }))
const quotaTables = new Set(["platform_web_usage", "platform_web_usage_activation"])
const Columns = z.array(
  z.object({
    results: z.array(
      z.object({ name: z.string(), type: z.string(), notnull: z.number(), pk: z.number() }),
    ),
  }),
)
const TriggerRows = z.array(z.object({ results: z.array(z.object({ sql: z.string() })) }))
const QuotaProbeRows = z.array(
  z.object({
    results: z.tuple([z.object({ found: z.union([z.literal(0), z.literal(1)]) })]),
  }),
)
const Deployment = z.object({
  versions: z.array(z.object({ version_id: z.uuid(), percentage: z.number() })).min(1),
})
const WorkerVersion = z.object({
  resources: z.object({
    bindings: z.array(
      z.object({
        name: z.string(),
        type: z.string(),
        database_id: z.uuid().optional(),
        text: z.string().optional(),
      }),
    ),
  }),
})

async function workerMetadata(...args: string[]) {
  const { stdout } = await run("wrangler", [...args, "--config", configPath, "--json"], {
    cwd: api,
    timeout: 30_000,
  }).catch(() => {
    throw new Error("Could not verify the serving Worker deployment.")
  })

  return stdout
}

async function assertServingRoutes(
  schedule: string,
  source: { binding: string; id: string },
  destination: { binding: string; id: string },
) {
  const status = Deployment.parse(JSON.parse(await workerMetadata("deployments", "status")))
  const serving = status.versions.filter((version) => version.percentage > 0)

  if (!serving.length) throw new Error("The Worker has no serving versions.")

  for (const version of serving) {
    const details = await workerMetadata("versions", "view", version.version_id)
    const {
      resources: { bindings },
    } = WorkerVersion.parse(JSON.parse(details))
    const scheduleBinding = bindings.find(
      (item) => item.type === "plain_text" && item.name === "PLATFORM_WEB_USAGE_SHARDS",
    )
    const matches = (expected: { binding: string; id: string }) =>
      bindings.some(
        (item) =>
          item.type === "d1" && item.name === expected.binding && item.database_id === expected.id,
      )

    if (scheduleBinding?.text !== schedule || !matches(source) || !matches(destination)) {
      throw new Error(
        "Deploy and verify the new quota route on every serving Worker before arming.",
      )
    }
  }
}

async function assertFence(database: string, kind: "start" | "end", month: string) {
  for (const trigger of quotaFence(kind, month)) {
    const [query] = TriggerRows.parse(
      JSON.parse(
        await wrangler(
          "execute",
          database,
          "--remote",
          "--json",
          "--command",
          `SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = '${trigger.name}'`,
        ),
      ),
    )

    if (query?.results[0]?.sql !== trigger.definition) {
      throw new Error(`The ${kind} fence for ${database} differs from the scheduled UTC month.`)
    }
  }
}

async function installFence(database: string, kind: "start" | "end", month: string) {
  for (const trigger of quotaFence(kind, month)) {
    await wrangler("execute", database, "--remote", "--yes", "--json", "--command", trigger.install)
  }

  await assertFence(database, kind, month)
}

async function assertNoFutureDebits(database: string, month: string) {
  const query = await wrangler(
    "execute",
    database,
    "--remote",
    "--json",
    "--command",
    `SELECT EXISTS (
       SELECT 1 FROM platform_web_usage
       WHERE pool IN ('tinyfish-search', 'tinyfish-fetch', 'exa') AND period >= '${month}'
     ) AS found`,
  )
  const [row] = QuotaProbeRows.parse(JSON.parse(query))

  if (row?.results[0].found !== 0) {
    throw new Error(
      "The source already has debits for the new month. Leave the destination locked and reconcile them.",
    )
  }
}

async function quotaArmed(database: string, month: string): Promise<boolean> {
  const query = await wrangler(
    "execute",
    database,
    "--remote",
    "--json",
    "--command",
    `SELECT EXISTS (
       SELECT 1 FROM platform_web_usage_activation WHERE month = '${month}'
     ) AS found`,
  )
  const [row] = QuotaProbeRows.parse(JSON.parse(query))

  return row?.results[0].found === 1
}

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

async function prepare(name: string, month: string) {
  const existing = Databases.parse(JSON.parse(await wrangler("list", "--json")))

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
  const [contents] = TableRows.parse(JSON.parse(tables))

  if (!contents || contents.results.some((table) => !quotaTables.has(table.name))) {
    throw new Error("The quota shard name is already used by a different database.")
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

  await wrangler(
    "execute",
    name,
    "--remote",
    "--yes",
    "--json",
    "--command",
    QUOTA_ACTIVATION_TABLE,
  )
  await installFence(name, "start", month)

  return info(name)
}

async function arm(schedule: string, bindings: z.infer<typeof Bindings>) {
  const { sourceBinding, destinationBinding, month } = latestWebQuotaCutover(schedule)
  const source = bindings.find((entry) => entry.binding === sourceBinding)?.database_name
  const destination = bindings.find((entry) => entry.binding === destinationBinding)?.database_name

  if (!source || !destination) throw new Error("Both quota bindings must be configured.")

  const [sourceInfo, destinationInfo] = await Promise.all([info(source), info(destination)])

  if (sourceInfo.uuid === destinationInfo.uuid) {
    throw new Error("The old and new quota bindings point to the same database.")
  }

  await assertFence(destination, "start", month)
  await assertServingRoutes(
    schedule,
    { binding: sourceBinding, id: sourceInfo.uuid },
    { binding: destinationBinding, id: destinationInfo.uuid },
  )
  await installFence(source, "end", month)
  await assertNoFutureDebits(source, month)
  await wrangler(
    "execute",
    destination,
    "--remote",
    "--yes",
    "--json",
    "--command",
    quotaActivation(month),
  )
  console.log(`The previous quota database now rejects periods starting ${month}-01 UTC.`)
}

async function main() {
  const args = process.argv.slice(2)
  const json = args.includes("--json")
  const apply = args.includes("--apply")
  const activate = args.includes("--arm")

  if (
    args.some((arg) => arg !== "--apply" && arg !== "--arm" && arg !== "--json") ||
    new Set(args).size !== args.length ||
    (activate && (apply || json))
  ) {
    throw new Error(
      "Use no arguments to plan, --apply to prepare, or --arm to fence a prepared rollover.",
    )
  }

  const { d1_databases, vars } = unstable_readConfig(
    { config: configPath },
    { useRedirectIfAvailable: false },
  )
  const schedule = z.string().optional().parse(vars.PLATFORM_WEB_USAGE_SHARDS)
  const bindings = Bindings.parse(d1_databases)

  if (activate) {
    if (!schedule) throw new Error("Configure a prepared rollover before arming it.")

    return arm(schedule, bindings)
  }

  const now = Date.now()
  const currentMonth = new Date(now).toISOString().slice(0, 7)
  const shards = platformWebUsageShards(schedule)
  const activeShard = shards.findLast(({ start }) => start <= currentMonth)
  const active = activeShard?.binding ?? "DB"
  const database = bindings.find((entry) => entry.binding === active)?.database_name

  if (!database) throw new Error("The active web quota database is missing from Wrangler config.")

  if (activeShard) {
    const armed = await quotaArmed(database, activeShard.start)

    if (!armed) {
      throw new Error(`The web quota rollout for ${activeShard.start} is overdue. Run --arm.`)
    }
  }

  const { database_size } = await info(database)
  const capacity = {
    workload: "web",
    database,
    bytes: database_size,
    threshold_bytes: prepareBytes,
  }

  const pending = shards.find(({ start }) => start > currentMonth)

  if (pending) {
    const destination = bindings.find((entry) => entry.binding === pending.binding)?.database_name

    if (!destination) {
      throw new Error("The scheduled web quota binding is missing from Wrangler config.")
    }

    const armed = await quotaArmed(destination, pending.start)
    const status = armed ? "armed" : "awaiting_arm"

    if (json) console.log(JSON.stringify({ ...capacity, status, starts: pending.start }))
    else if (armed) console.log(`A rollover is armed for ${pending.start}-01 UTC.`)
    else console.log(`Run --arm before the rollover on ${pending.start}-01 UTC.`)

    return
  }

  if (database_size < prepareBytes) {
    if (json) console.log(JSON.stringify({ ...capacity, status: "ready" }))
    else console.log(`${database}: ${database_size} bytes. No rollover is needed below 60%.`)

    return
  }

  const lead = new Date(now + rolloutLeadMs)
  const start = new Date(Date.UTC(lead.getUTCFullYear(), lead.getUTCMonth() + 1, 1))
  const month = start.toISOString().slice(0, 7)
  const name = `vex-web-usage-${month}`
  const nextSchedule = schedule ? `${schedule},${month}` : month
  const binding = platformWebUsageBinding(start.getTime(), nextSchedule)
  const shard = apply ? await prepare(name, month) : null
  const plan = {
    ...capacity,
    status: shard ? "prepared" : "plan",
    starts: month,
    binding: { binding, database_name: name, database_id: shard?.uuid ?? null },
    variable: { name: "PLATFORM_WEB_USAGE_SHARDS", value: nextSchedule },
  }

  if (json) {
    console.log(JSON.stringify(plan))

    return
  }

  console.log(JSON.stringify(plan, null, 2))
  console.log(
    shard
      ? "Add the binding and schedule to Wrangler, deploy, then arm before activation."
      : "Dry run. Run with --apply to prepare the database.",
  )
}

try {
  await main()
} catch (cause) {
  console.error(errorMessage(cause, "Could not verify or prepare the quota database."))
  process.exitCode = 1
}
