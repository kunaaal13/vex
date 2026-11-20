import { execFile } from "node:child_process"
import { join } from "node:path"
import { promisify } from "node:util"

import { z } from "zod"

const api = join(import.meta.dirname, "..")
const run = promisify(execFile)
const databases = [
  { name: "vex-core", config: join(api, "wrangler.jsonc") },
  { name: "vex-waitlist", config: join(api, "../site/wrangler.toml") },
] as const
const Metadata = z.object({
  name: z.string(),
  database_size: z.number().int().nonnegative(),
})
const paidLimitBytes = 10_000_000_000
const warningBytes = paidLimitBytes * 0.75

const results = await Promise.allSettled(
  databases.map(async ({ name, config }) => {
    const { stdout } = await run("wrangler", ["d1", "info", name, "--config", config, "--json"], {
      cwd: api,
      timeout: 30_000,
    })
    const metadata = Metadata.parse(JSON.parse(stdout))

    if (metadata.name !== name) throw new Error("Wrangler returned a different database.")

    const bytes = metadata.database_size

    return { name, bytes, needsAttention: bytes >= warningBytes }
  }),
)

for (const [index, result] of results.entries()) {
  if (result.status === "rejected") {
    console.error(`${databases[index]?.name}: could not verify capacity. Check Wrangler access.`)
    process.exitCode = 1
    continue
  }

  const { name, bytes, needsAttention } = result.value
  const usage = (100 * bytes) / paidLimitBytes

  console.log(`${name}: ${bytes} bytes (${usage.toFixed(4)}% of paid D1 limit)`)

  if (needsAttention) {
    console.error(`${name}: at or above the 75% capacity threshold.`)
    process.exitCode = 1
  }
}
