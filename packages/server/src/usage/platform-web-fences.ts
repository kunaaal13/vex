type QuotaFence = "start" | "end"

/** Prepared shard readiness survives a retry of the prepare command. */
export const QUOTA_ACTIVATION_TABLE =
  "CREATE TABLE IF NOT EXISTS platform_web_usage_activation (month TEXT PRIMARY KEY NOT NULL)"

/** Opens a prepared quota database after its predecessor is fenced. */
export function quotaActivation(month: string): string {
  const start = quotaMonth(month)

  return `INSERT OR IGNORE INTO platform_web_usage_activation (month) VALUES ('${start}')`
}

function quotaMonth(month: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error("Quota fences require a UTC month.")
  }

  return month
}

/** The two SQLite triggers needed to bound the periods one quota database may write. */
export function quotaFence(kind: QuotaFence, month: string) {
  const boundary = quotaMonth(month)
  const operator = kind === "start" ? "<" : ">="
  const monthPattern = "[0-9][0-9][0-9][0-9]-[0-9][0-9]"

  return (["INSERT", "UPDATE"] as const).map((event) => {
    const name = `platform_web_usage_${kind}_${event.toLowerCase()}`
    const inactive =
      kind === "start"
        ? ` OR NOT EXISTS (SELECT 1 FROM platform_web_usage_activation WHERE month = '${boundary}')`
        : ""
    const changedPeriod = event === "UPDATE" ? " OR OLD.period <> NEW.period" : ""
    const definition = `CREATE TRIGGER ${name} BEFORE ${event} ON platform_web_usage
WHEN NEW.period ${operator} '${boundary}'${inactive}${changedPeriod}
  OR substr(NEW.period, 6, 2) NOT BETWEEN '01' AND '12'
  OR (NEW.period NOT GLOB '${monthPattern}' AND NEW.period NOT GLOB '${monthPattern}-[0-3][0-9]')
BEGIN SELECT RAISE(ABORT, 'Quota period belongs to another database'); END`

    return {
      name,
      definition,
      install: definition.replace("CREATE TRIGGER ", "CREATE TRIGGER IF NOT EXISTS "),
    }
  })
}
