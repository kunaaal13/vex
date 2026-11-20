/** Picks the one database that owns all provider debits for the specified UTC instant. */
export function platformWebUsageBinding(
  now: number,
  schedule?: string,
): "DB" | `WEB_USAGE_D1_${string}` {
  const currentMonth = new Date(now).toISOString().slice(0, 7)
  let lastMonth = ""
  let binding: "DB" | `WEB_USAGE_D1_${string}` = "DB"

  for (const start of schedule?.split(",") ?? []) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(start) || start <= lastMonth) {
      throw new Error("The web quota database activation schedule is invalid.")
    }

    lastMonth = start

    // Daily and monthly provider windows both reset at this boundary.
    if (start <= currentMonth) binding = `WEB_USAGE_D1_${start.replace("-", "")}`
  }

  return binding
}
