import {
  decisionActions,
  DESK_CAP_WINDOW_MS,
  DESK_DAILY_CAP,
  deskCardId,
  RECENT_CLOSED_CARDS,
  withActionIds,
} from "@vex/core/desk/desk"
import {
  type BotDeskPostInput,
  DeskAction,
  type DeskCard,
  DeskSource,
  DeskStatus,
} from "@vex/core/desk/schema"
import { isNumber } from "@vex/core/utils/guards"
import { DeskCardRow } from "@vex/server/database/user-hub"
import { z } from "zod"

const Sources = z.array(DeskSource)
const Actions = z.array(DeskAction)

/** A JSON text column read with `schema`; text that is not JSON reads as null. */
function parseJsonColumn<T>(schema: z.ZodType<T>, text: string) {
  try {
    return schema.safeParse(JSON.parse(text))
  } catch {
    return schema.safeParse(null)
  }
}

/** A row as a card, or null (logged by id) when it no longer parses. */
function toCard(raw: Record<string, SqlStorageValue>): DeskCard | null {
  const row = DeskCardRow.safeParse(raw)

  if (!row.success) {
    console.error("Desk card row does not match DeskCardRow; skipped")

    return null
  }

  const sources = parseJsonColumn(Sources, row.data.sources)
  const actions = parseJsonColumn(Actions, row.data.actions)
  const status = DeskStatus.safeParse(row.data.status)

  if (!sources.success || !actions.success || !status.success) {
    console.error(`Desk card ${row.data.id}: unreadable sources, actions or status; skipped`)

    return null
  }

  return {
    id: row.data.id,
    botId: row.data.bot_id,
    threadId: row.data.thread_id,
    turnId: row.data.turn_id,
    title: row.data.title,
    why: row.data.why,
    found: row.data.found,
    sources: sources.data,
    actions: actions.data,
    status: status.data,
    snoozeUntil: row.data.snooze_until,
    createdAt: row.data.created_at,
    actedActionId: row.data.acted_action_id,
    actedTurnId: row.data.acted_turn_id,
  }
}

function readCards(rows: readonly Record<string, SqlStorageValue>[]): DeskCard[] {
  return rows.flatMap((row) => {
    const card = toCard(row)

    return card ? [card] : []
  })
}

/** Every open or snoozed card, then the newest `RECENT_CLOSED_CARDS` closed ones; newest first. */
export function listDeskCards(storage: DurableObjectStorage): DeskCard[] {
  const live = storage.sql
    .exec("SELECT * FROM desk_cards WHERE status IN ('open', 'snoozed') ORDER BY created_at DESC")
    .toArray()

  const closed = storage.sql
    .exec(
      "SELECT * FROM desk_cards WHERE status IN ('acted', 'dismissed') ORDER BY closed_at DESC LIMIT ?",
      RECENT_CLOSED_CARDS,
    )
    .toArray()

  return readCards([...live, ...closed])
}

/** One card, or null. */
export function getDeskCard(storage: DurableObjectStorage, id: string): DeskCard | null {
  const [row] = storage.sql.exec("SELECT * FROM desk_cards WHERE id = ?", id).toArray()

  return row ? toCard(row) : null
}

export type PostResult =
  | { status: "posted"; card: DeskCard }
  | { status: "replay"; card: DeskCard }
  | { status: "capped" }

/**
 * Stores a bot's card. A resent tool call returns the card it made the first time; past
 * `DESK_DAILY_CAP` cards from this bot in the last day, nothing is stored.
 */
export function postDeskCard(
  storage: DurableObjectStorage,
  input: BotDeskPostInput,
  now: number,
): PostResult {
  const id = deskCardId(input.botId, input.turnId, input.callId)
  const earlier = getDeskCard(storage, id)

  if (earlier) return { status: "replay", card: earlier }

  const [counted] = storage.sql
    .exec(
      "SELECT COUNT(*) AS n FROM desk_cards WHERE bot_id = ? AND created_at > ?",
      input.botId,
      now - DESK_CAP_WINDOW_MS,
    )
    .toArray()

  if (Number(counted?.n ?? 0) >= DESK_DAILY_CAP) return { status: "capped" }

  const { card } = input
  const actions = card.decision ? decisionActions(card.decision) : card.actions

  storage.sql.exec(
    `INSERT INTO desk_cards (id, bot_id, thread_id, turn_id, title, why, found, sources, actions,
      status, snooze_until, created_at, closed_at, acted_action_id, acted_turn_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, NULL, NULL, NULL)`,
    id,
    input.botId,
    input.threadId,
    input.turnId,
    card.title,
    card.why,
    card.found,
    JSON.stringify(card.sources),
    JSON.stringify(withActionIds(actions)),
    now,
  )

  const posted = getDeskCard(storage, id)

  if (!posted) throw new Error("The card was not saved")

  return { status: "posted", card: posted }
}

/**
 * Marks a showing card acted on with `actionId`, once: false when it was already closed, so two
 * taps (or two tabs) never run the action twice.
 */
export function markActed(
  storage: DurableObjectStorage,
  id: string,
  actionId: string,
  now: number,
): boolean {
  const changed = storage.sql.exec(
    `UPDATE desk_cards SET status = 'acted', acted_action_id = ?, closed_at = ?, snooze_until = NULL
        WHERE id = ? AND status IN ('open', 'snoozed')`,
    actionId,
    now,
    id,
  ).rowsWritten

  return changed > 0
}

/** Puts an acted card back as open, when its action could not start. */
export function reopenDeskCard(storage: DurableObjectStorage, id: string): void {
  storage.sql.exec(
    `UPDATE desk_cards SET status = 'open', closed_at = NULL, acted_action_id = NULL
      WHERE id = ? AND status = 'acted'`,
    id,
  )
}

/** The turn an acted card's action started, once it is known. */
export function setActedTurn(storage: DurableObjectStorage, id: string, turnId: number): void {
  storage.sql.exec("UPDATE desk_cards SET acted_turn_id = ? WHERE id = ?", turnId, id)
}

/** Dismisses a showing card. */
export function dismissDeskCard(storage: DurableObjectStorage, id: string, now: number): void {
  storage.sql.exec(
    `UPDATE desk_cards SET status = 'dismissed', closed_at = ?, snooze_until = NULL
      WHERE id = ? AND status IN ('open', 'snoozed')`,
    now,
    id,
  )
}

/** Hides a showing card until `until`. */
export function snoozeDeskCard(storage: DurableObjectStorage, id: string, until: number): void {
  storage.sql.exec(
    `UPDATE desk_cards SET status = 'snoozed', snooze_until = ?
      WHERE id = ? AND status IN ('open', 'snoozed')`,
    until,
    id,
  )
}

/** Deletes a deleted bot's cards. */
export function deleteBotDeskCards(storage: DurableObjectStorage, botId: number): void {
  storage.sql.exec("DELETE FROM desk_cards WHERE bot_id = ?", botId)
}

/** The earliest snooze still to end after `now`, so the hub can wake and rebroadcast then. */
export function nextSnoozeEnd(storage: DurableObjectStorage, now: number): number | null {
  const [row] = storage.sql
    .exec(
      "SELECT MIN(snooze_until) AS at FROM desk_cards WHERE status = 'snoozed' AND snooze_until > ?",
      now,
    )
    .toArray()

  const at = row?.at

  return isNumber(at) ? at : null
}
