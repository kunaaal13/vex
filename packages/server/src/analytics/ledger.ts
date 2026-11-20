import { z } from "zod"

/**
 * The turn ledger: one row per finished turn, kept in PlanetScale instead of D1. It is the only
 * store that can answer questions across every account and bot, because each bot's turns live in
 * its own Durable Object and no single query can reach them all.
 */

/** A closed execution turn and the tokens its engine reported in the event log. */
export interface TurnUsage {
  userId: string
  botId: number
  threadId: number
  turnId: number
  /** When the turn started, to distinguish turns after a bot ID is reused. */
  startedAt: number
  /** When the turn closed, epoch milliseconds on the bot's clock. */
  at: number
  inputTokens: number
  outputTokens: number
}

/** One day and person's activity: the report's unit. */
export const ActivityRow = z.object({
  day: z.string(),
  user_id: z.string(),
  turns: z.coerce.number().int(),
  input_tokens: z.coerce.number().int(),
  output_tokens: z.coerce.number().int(),
})

export type ActivityRow = z.infer<typeof ActivityRow>

/**
 * Accounts can have the same bot and turn IDs. A replacement bot can also reuse both IDs from
 * a deleted bot in the same account, so the key includes the turn's durable start time.
 */
export const TURN_LEDGER_KEY = ["user_id", "bot_id", "turn_id", "started_at"] as const

/** The key as a statement spells it. */
export const TURN_LEDGER_KEY_COLUMNS = TURN_LEDGER_KEY.join(", ")

/** Writes the final snapshot once, including when the same closure is retried. */
export const SAVE_TURN_SQL = `INSERT INTO turn_ledger
  (user_id, bot_id, turn_id, thread_id, started_at, settled_at, input_tokens, output_tokens)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
ON CONFLICT (${TURN_LEDGER_KEY_COLUMNS}) DO NOTHING`

/** The placeholders `SAVE_TURN_SQL` binds, in order. */
export function saveTurnParams(turn: TurnUsage): (string | number)[] {
  return [
    turn.userId,
    turn.botId,
    turn.turnId,
    turn.threadId,
    turn.startedAt,
    turn.at,
    turn.inputTokens,
    turn.outputTokens,
  ]
}

const DAY_MS = 86_400_000

/** A ledger timestamp's UTC date, as the rollup's `day` column holds it. */
const SETTLED_DAY = "DATE '1970-01-01' + (settled_at / 86400000)::integer"

/**
 * Turns and tokens per UTC day and person, over `since` (inclusive) to `until` (exclusive) in epoch
 * milliseconds, bound by `activityParams`. The range is half open so a turn counted in one report is
 * not counted in the next. Whole days come from the `turn_ledger_day` rollup; only the window's
 * partial first and last days are scanned from the ledger, so the scan stays at most two days long
 * however wide the window is.
 */
export const ACTIVITY_SQL = `SELECT
    to_char(day, 'YYYY-MM-DD') AS day,
    user_id,
    turns,
    input_tokens,
    output_tokens
  FROM turn_ledger_day
  WHERE day >= DATE '1970-01-01' + ($3::bigint / 86400000)::integer
    AND day < DATE '1970-01-01' + ($4::bigint / 86400000)::integer
UNION ALL
SELECT
    to_char(${SETTLED_DAY}, 'YYYY-MM-DD') AS day,
    user_id,
    count(*)::bigint AS turns,
    coalesce(sum(input_tokens), 0)::bigint AS input_tokens,
    coalesce(sum(output_tokens), 0)::bigint AS output_tokens
  FROM turn_ledger
  WHERE (settled_at >= $1 AND settled_at < $3) OR (settled_at >= $4 AND settled_at < $2)
  GROUP BY 1, 2
ORDER BY 1, 2`

/**
 * The placeholders `ACTIVITY_SQL` binds: the window, then the whole UTC days inside it. A window
 * inside one day has no whole day, so both day bounds sit on `until` and the ledger answers it all.
 */
export function activityParams({ since, until }: { since: number; until: number }): number[] {
  const firstWholeDay = Math.ceil(since / DAY_MS) * DAY_MS
  const lastWholeDayEnd = Math.floor(until / DAY_MS) * DAY_MS

  if (firstWholeDay > lastWholeDayEnd) return [since, until, until, until]

  return [since, until, firstWholeDay, lastWholeDayEnd]
}

/** The UTC day a timestamp falls in, as the report's `day` column spells it. */
export function dayOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}
