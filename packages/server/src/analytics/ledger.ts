import { z } from "zod"

/**
 * The turn ledger: one row per finished turn, kept in PlanetScale instead of D1. It is the only
 * store that can answer questions across every account and bot, because each bot's turns live in
 * its own Durable Object and no single query can reach them all.
 */

/** One finished turn's tokens, as the bot's event log reports them. */
export interface TurnUsage {
  userId: string
  botId: number
  threadId: number
  turnId: number
  /** When the turn's usage was recorded, epoch milliseconds on the bot's clock. */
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
 * The ledger's primary key, as migration 0002 builds it: the account, the bot and the turn.
 * `bots.id` and `turns.id` are each a primary key inside one account's own UserHub, so two
 * accounts' first turns are both `(1, 1)` and only the account keeps them apart.
 *
 * Every statement that names the key reads it from here — the append below and the benchmark's
 * bulk load — because a conflict target the branch does not have is refused outright, and a
 * hardcoded copy is what let the benchmark rot through the rekey.
 */
export const TURN_LEDGER_KEY = ["user_id", "bot_id", "turn_id"] as const

/** The key as a statement spells it. */
export const TURN_LEDGER_KEY_COLUMNS = TURN_LEDGER_KEY.join(", ")

/**
 * Adds a turn's tokens, or adds them again to the row a longer turn already wrote (a second
 * opinion spends its own tokens inside the same turn).
 */
export const APPEND_TURN_SQL = `INSERT INTO turn_ledger
  (user_id, bot_id, turn_id, thread_id, settled_at, input_tokens, output_tokens)
VALUES ($1, $2, $3, $4, $5, $6, $7)
ON CONFLICT (${TURN_LEDGER_KEY_COLUMNS}) DO UPDATE SET
  settled_at = EXCLUDED.settled_at,
  input_tokens = turn_ledger.input_tokens + EXCLUDED.input_tokens,
  output_tokens = turn_ledger.output_tokens + EXCLUDED.output_tokens`

/** The placeholders `APPEND_TURN_SQL` binds, in order. */
export function appendTurnParams(turn: TurnUsage): (string | number)[] {
  return [
    turn.userId,
    turn.botId,
    turn.turnId,
    turn.threadId,
    turn.at,
    turn.inputTokens,
    turn.outputTokens,
  ]
}

/**
 * Turns and tokens per UTC day and person, over `$1` (inclusive) to `$2` (exclusive) in epoch
 * milliseconds. The range is half open so a turn counted in one report is not counted in the next.
 */
export const ACTIVITY_SQL = `SELECT
    to_char(to_timestamp(settled_at / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
    user_id,
    count(*)::bigint AS turns,
    coalesce(sum(input_tokens), 0)::bigint AS input_tokens,
    coalesce(sum(output_tokens), 0)::bigint AS output_tokens
  FROM turn_ledger
  WHERE settled_at >= $1 AND settled_at < $2
  GROUP BY 1, 2
  ORDER BY 1, 2`

/** The UTC day a timestamp falls in, as the report's `day` column spells it. */
export function dayOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}
