/** Picks the one database that owns all provider debits for the specified UTC instant. */
export function platformWebUsageBinding(
  now: number,
  schedule?: string,
): "DB" | `WEB_USAGE_D1_${string}` {
  const currentMonth = new Date(now).toISOString().slice(0, 7)
  const active = platformWebUsageShards(schedule).findLast(({ start }) => start <= currentMonth)

  return active?.binding ?? "DB"
}

/** Validates the append-only schedule and names each configured D1 binding. */
export function platformWebUsageShards(schedule?: string) {
  let lastMonth = ""
  const shards: { start: string; binding: `WEB_USAGE_D1_${string}` }[] = []

  for (const start of schedule?.split(",") ?? []) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(start) || start <= lastMonth) {
      throw new Error("The web quota database activation schedule is invalid.")
    }

    lastMonth = start

    shards.push({ start, binding: `WEB_USAGE_D1_${start.replace("-", "")}` })
  }

  return shards
}

/** Resolves the most recent configured cutover independent of the time a retry starts. */
export function latestWebQuotaCutover(schedule: string) {
  const destination = platformWebUsageShards(schedule).at(-1)

  if (!destination) throw new Error("Configure a prepared rollover before arming it.")

  const startsAt = Date.parse(`${destination.start}-01T00:00:00Z`)

  return {
    month: destination.start,
    sourceBinding: platformWebUsageBinding(startsAt - 1, schedule),
    destinationBinding: destination.binding,
  }
}
