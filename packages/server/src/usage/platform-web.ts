import { platformWebUsageBinding, platformWebUsageShards } from "./platform-web-shards"

/** One outbound request paid for by Vex or admitted against a shared free allowance. */
export type PlatformWebRequest = "tinyfish-search" | "tinyfish-fetch" | "exa-search" | "exa-fetch"

/** Native D1 bindings for the web quota ledger, with append-only UTC activation months. */
export interface PlatformWebUsageEnv {
  DB: D1Database
  PLATFORM_WEB_USAGE_SHARDS?: string
  [binding: `WEB_USAGE_D1_${string}`]: D1Database | undefined
}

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
  env: PlatformWebUsageEnv,
  userId: string,
  request: PlatformWebRequest,
  now: number,
): Promise<boolean> {
  const allowance = ALLOWANCES[request]
  const db = env[platformWebUsageBinding(now, env.PLATFORM_WEB_USAGE_SHARDS)]
  const period = new Date(now).toISOString().slice(0, allowance.periodLength)

  // Falling back to core would start a fresh allowance during a partially configured rollout.
  if (!db) throw new Error("The active web quota database is unavailable.")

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

/** How long quota rows outlive their period: the previous month stays readable for support. */
const KEPT_MONTHS = 2

/**
 * Deletes quota rows whose period ended more than `KEPT_MONTHS` months ago, in every quota
 * database, in short batches. Periods are `YYYY-MM` or `YYYY-MM-DD`, so one string bound covers both.
 */
export async function prunePlatformWebUsage(env: PlatformWebUsageEnv, now: number) {
  const date = new Date(now)
  const cutoff = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - KEPT_MONTHS + 1, 1))
    .toISOString()
    .slice(0, 7)
  const limit = 500
  const databases = new Set([env.DB])

  for (const { binding } of platformWebUsageShards(env.PLATFORM_WEB_USAGE_SHARDS)) {
    const shard = env[binding]

    if (shard) databases.add(shard)
  }

  let deleted = 0

  for (const db of databases) {
    const prune = db
      .prepare(`DELETE FROM platform_web_usage WHERE rowid IN (
        SELECT rowid FROM platform_web_usage WHERE period < ? LIMIT ?
      )`)
      .bind(cutoff, limit)

    for (let batch = 0; batch < 30; batch++) {
      const { meta } = await prune.run()

      deleted += meta.changes

      if (meta.changes < limit) break
    }
  }

  return deleted
}
