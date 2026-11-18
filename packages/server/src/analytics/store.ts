import type { ActivityRow, TurnUsage } from "./ledger"
import { postgresLedger } from "./postgres"

/**
 * The ledger's only seam. Call sites record a turn through `recordTurn` and read a report through
 * `instanceActivity`; neither touches SQL, a driver or a connection string, so the store behind
 * them can move without touching a caller.
 */
export interface AnalyticsStore {
  /** Adds one turn's tokens, or adds more to the row that turn already has. */
  appendTurn(turn: TurnUsage): Promise<void>
  /** Turns and tokens per day and person, `since` inclusive to `until` exclusive, epoch ms. */
  activity(range: { since: number; until: number }): Promise<ActivityRow[]>
}

/** What the ledger needs from the Worker's environment: one URL, absent when the store is off. */
export interface AnalyticsEnv {
  /**
   * `postgresql://<role>:<password>@<host>:5432/<database>` for the PlanetScale branch, read over
   * HTTP. Unset means no ledger: turns are not recorded and the report says it is not configured.
   */
  ANALYTICS_DATABASE_URL?: string
}

// `wrangler types` cannot know a secret the deployment may not set, and this module is where it is
// read: declaring it here reaches every program that imports the seam, not only the Worker's.
declare global {
  interface Env extends AnalyticsEnv {}
}

/** The ledger this environment can reach, or null when nobody configured one. */
export function analyticsStore(env: AnalyticsEnv): AnalyticsStore | null {
  const url = env.ANALYTICS_DATABASE_URL?.trim()

  return url ? postgresLedger(url) : null
}

/**
 * Records one finished turn in the ledger. A missing or failing ledger never fails the turn that
 * produced it: this is derived data, and D1's monthly usage stays the authoritative spend.
 */
export async function recordTurn(env: AnalyticsEnv, turn: TurnUsage): Promise<void> {
  await analyticsStore(env)?.appendTurn(turn)
}
