/** One outbound request paid for by Vex or admitted against a shared free allowance. */
export type PlatformWebRequest = "tinyfish-search" | "tinyfish-fetch" | "exa-search" | "exa-fetch"

interface WebAllowance {
  pool: string
  periodLength: 7 | 10
  debit: number
  accountLimit: number
  platformLimit: number
}

const ALLOWANCES = {
  // Use at most half the published daily allowance to leave room across provider reset times.
  "tinyfish-search": {
    pool: "tinyfish-search",
    periodLength: 10,
    debit: 1,
    accountLimit: 120,
    platformLimit: 6_000,
  },
  "tinyfish-fetch": {
    pool: "tinyfish-fetch",
    periodLength: 10,
    debit: 1,
    accountLimit: 30,
    platformLimit: 500,
  },
  // Exa auto search with at most ten results is $0.007. A single text fetch is $0.001.
  // The two endpoints draw from the same monthly USD allowance, expressed in millionths of a dollar.
  "exa-search": {
    pool: "exa",
    periodLength: 7,
    debit: 7_000,
    accountLimit: 2_000_000,
    platformLimit: 10_000_000,
  },
  "exa-fetch": {
    pool: "exa",
    periodLength: 7,
    debit: 1_000,
    accountLimit: 2_000_000,
    platformLimit: 10_000_000,
  },
} satisfies Record<PlatformWebRequest, WebAllowance>

/** Counts an attempt before sending it so concurrent bots cannot each claim the last allowance. */
export async function claimPlatformWebRequest(
  db: D1Database,
  userId: string,
  request: PlatformWebRequest,
  now: number,
): Promise<boolean> {
  const allowance = ALLOWANCES[request]
  const period = new Date(now).toISOString().slice(0, allowance.periodLength)
  const result = await db
    .prepare(`
      INSERT INTO platform_web_usage (pool, period, user_id, units)
      SELECT ?1, ?2, ?3, ?4
      WHERE COALESCE((
        SELECT units FROM platform_web_usage WHERE pool = ?1 AND period = ?2 AND user_id = ?3
      ), 0) + ?4 <= ?5
      AND COALESCE((
        SELECT SUM(units) FROM platform_web_usage WHERE pool = ?1 AND period = ?2
      ), 0) + ?4 <= ?6
      ON CONFLICT (pool, period, user_id) DO UPDATE SET units = units + excluded.units
    `)
    .bind(
      allowance.pool,
      period,
      userId,
      allowance.debit,
      allowance.accountLimit,
      allowance.platformLimit,
    )
    .run()

  return result.meta.changes === 1
}
