import type { D1Database } from "@cloudflare/workers-types"

/** Paid D1 database limit and early warning threshold in bytes. */
export const D1_CAPACITY_BYTES = 10_000_000_000
export const D1_WARNING_BYTES = 7_500_000_000

/** Reads physical size from the bound database without scanning application rows. */
export async function readD1Capacity(database: D1Database): Promise<number> {
  const result = await database.prepare("SELECT 1").all()
  const bytes = result.meta.size_after

  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new Error("D1 did not report its database size.")
  }

  return bytes
}

/** Reports capacity to Worker logs and fails the scheduled event at the warning threshold. */
export async function reportD1Capacity(name: string, database?: D1Database): Promise<void> {
  if (!database) throw new Error(`D1 capacity binding missing for ${name}.`)

  const bytes = await readD1Capacity(database)
  const capacity = { database: name, bytes, warningBytes: D1_WARNING_BYTES }

  if (bytes >= D1_WARNING_BYTES) {
    console.error("d1.capacity.warning", capacity)

    throw new Error(`D1 capacity threshold reached for ${name}.`)
  }

  console.info("d1.capacity.healthy", capacity)
}
