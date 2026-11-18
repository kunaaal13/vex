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

/**
 * Ledger writes this isolate has seen refused since it started. Best effort: a turn is recorded in
 * the bot's Durable Object, which is not always the isolate answering the report, so a zero here
 * never proves every write landed. The log line is the reliable signal; this gives the report a way
 * to say an empty ledger is a failing one.
 */
let failedWrites = 0

/** How many ledger writes have failed in this isolate, which the report carries as `dropped`. */
export function ledgerWriteFailures(): number {
  return failedWrites
}

/** The ledger this environment can reach, or null when nobody configured one. */
export function analyticsStore(env: AnalyticsEnv): AnalyticsStore | null {
  const url = env.ANALYTICS_DATABASE_URL?.trim()

  return url ? postgresLedger(url) : null
}

/**
 * Records one finished turn in the ledger. A missing or failing ledger never fails the turn that
 * produced it: this is derived data, and D1's monthly usage stays the authoritative spend. A refused
 * write is logged and counted instead, so it cannot pass as a quiet instance.
 */
export async function recordTurn(
  env: AnalyticsEnv,
  turn: TurnUsage,
  store?: AnalyticsStore | null,
): Promise<void> {
  try {
    const target = store === undefined ? analyticsStore(env) : store

    await target?.appendTurn(turn)
  } catch (cause) {
    failedWrites += 1

    // The class alone: the driver's message carries the branch host.
    console.error("ledger write failed", cause instanceof Error ? cause.name : typeof cause)
  }
}
