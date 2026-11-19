import type { ActivityRow, TurnUsage } from "./ledger"
import { postgresLedger } from "./postgres"

/**
 * The ledger's only seam. Call sites record a turn through `recordTurn` and read a report through
 * `instanceActivity`; neither touches SQL, a driver or a connection string, so the store behind
 * them can move without touching a caller.
 */
export interface AnalyticsStore {
  /** Saves the final usage snapshot once for a closed turn. */
  saveTurn(turn: TurnUsage): Promise<void>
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

/**
 * Ledger writes this isolate has seen refused since it started. Not durable, and not shared: a
 * turn is recorded in the bot's Durable Object, which is almost never the isolate answering the
 * report, so an isolate that has refused nothing reads as zero however broken the ledger is. The
 * log line is the only reliable signal; this exists so a report answered by an isolate that has
 * seen refusals says so instead of reading as an idle instance.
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

    await target?.saveTurn(turn)
  } catch (cause) {
    failedWrites += 1

    // The class alone: the driver's message carries the branch host.
    console.error("ledger write failed", cause instanceof Error ? cause.name : typeof cause)
  }
}

/** Reads one closed execution turn from the BotAgent's own persisted log and saves its snapshot. */
export async function recordTurnFromLog(
  env: AnalyticsEnv,
  storage: DurableObjectStorage,
  ids: Pick<TurnUsage, "userId" | "botId" | "threadId" | "turnId">,
): Promise<void> {
  try {
    const [turn] = storage.sql.exec<
      Pick<TurnUsage, "startedAt" | "at" | "inputTokens" | "outputTokens">
    >(
      `SELECT t.started_at AS startedAt, t.ended_at AS at,
        COALESCE(SUM(json_extract(e.payload, '$.inputTokens')), 0) AS inputTokens,
        COALESCE(SUM(json_extract(e.payload, '$.outputTokens')), 0) AS outputTokens
      FROM turns AS t
      LEFT JOIN events AS e ON e.thread_id = t.thread_id AND e.turn_id = t.id AND e.type = 'usage'
      WHERE t.id = ? AND t.thread_id = ? AND t.ended_at IS NOT NULL
      GROUP BY t.id`,
      ids.turnId,
      ids.threadId,
    )

    if (turn) await recordTurn(env, { ...ids, ...turn })
  } catch {
    failedWrites += 1
    console.error("Could not read activity ledger turn snapshot")
  }
}
