import { CardRow } from "@vex/server/database/bot-agent"

/** The stored approval card with this id, or null. */
export function cardById(storage: DurableObjectStorage, cardId: string): CardRow | null {
  const [row] = storage.sql.exec("SELECT * FROM cards WHERE id = ?", cardId).toArray()

  return row ? CardRow.parse(row) : null
}

/**
 * How many times in a row the user allowed `action` on a card: allowed cards since the last denied
 * one. Expired cards do not break the streak.
 */
export function allowStreak(storage: DurableObjectStorage, action: string): number {
  const [row] = storage.sql
    .exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM cards WHERE action = ? AND state = 'allowed' AND opened_seq > COALESCE(
         (SELECT MAX(opened_seq) FROM cards WHERE action = ? AND state = 'denied'), 0)`,
      action,
      action,
    )
    .toArray()

  return row?.n ?? 0
}

/** All open approval cards across the bot's chats. */
export function openCards(storage: DurableObjectStorage): CardRow[] {
  return storage.sql
    .exec("SELECT * FROM cards WHERE state = 'open'")
    .toArray()
    .map((row) => CardRow.parse(row))
}
