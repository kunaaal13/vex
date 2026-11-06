import { RoutineRow } from "@kriyabot/database/bot-agent"
import {
  type QuietHours,
  type Routine,
  RoutineSchedule,
  RoutineWatch,
} from "@kriyabot/protocol/routines"

/** A BotAgent's routines in its SQLite. */

/** The fields a user sets on a routine. */
export interface RoutineFields {
  name: string
  prompt: string
  schedule: RoutineSchedule
  timezone: string
  watch?: RoutineWatch | null | undefined
  quietHours?: QuietHours | null | undefined
  checkIn?: boolean | undefined
}

/** A row's quiet hours, when both ends are set. */
export function quietHoursOf(row: RoutineRow): QuietHours | null {
  return row.quiet_start && row.quiet_end ? { start: row.quiet_start, end: row.quiet_end } : null
}

export function toRoutine(row: RoutineRow, botId: number): Routine {
  return {
    id: row.id,
    botId,
    name: row.name,
    prompt: row.prompt,
    schedule: RoutineSchedule.parse(JSON.parse(row.schedule)),
    timezone: row.timezone,
    paused: row.paused === 1,
    watch: row.watch ? RoutineWatch.parse(JSON.parse(row.watch)) : null,
    quietHours: quietHoursOf(row),
    checkIn: row.check_in === 1,
    checkedAt: row.checked_at,
    threadId: row.thread_id,
    nextAt: row.paused === 1 ? null : row.next_at,
    lastRunAt: row.last_run_at,
  }
}

export function routineRows(storage: DurableObjectStorage): RoutineRow[] {
  return storage.sql
    .exec("SELECT * FROM routines ORDER BY created_at")
    .toArray()
    .map((row) => RoutineRow.parse(row))
}

export function routineRow(storage: DurableObjectStorage, id: number): RoutineRow | null {
  const [row] = storage.sql.exec("SELECT * FROM routines WHERE id = ?", id).toArray()

  return row ? RoutineRow.parse(row) : null
}

export function insertRoutine(
  storage: DurableObjectStorage,
  routine: RoutineFields,
  threadId: number,
  nextAt: number,
  now: number,
): number {
  const [row] = storage.sql
    .exec(
      `INSERT INTO routines (name, prompt, schedule, timezone, watch, quiet_start, quiet_end, check_in,
          thread_id, next_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      routine.name,
      routine.prompt,
      JSON.stringify(routine.schedule),
      routine.timezone,
      routine.watch ? JSON.stringify(routine.watch) : null,
      routine.quietHours?.start ?? null,
      routine.quietHours?.end ?? null,
      routine.checkIn ? 1 : 0,
      threadId,
      nextAt,
      now,
    )
    .toArray()

  return RoutineRow.pick({ id: true }).parse(row).id
}

/**
 * Changes a routine. A different watched URL (or none) forgets the old baseline, so the next check
 * records a fresh one instead of reporting the whole page as changed.
 */
export function updateRoutine(
  storage: DurableObjectStorage,
  id: number,
  routine: RoutineFields,
  nextAt: number,
): void {
  const watch = routine.watch ? JSON.stringify(routine.watch) : null

  storage.sql.exec(
    `UPDATE routines SET name = ?, prompt = ?, schedule = ?, timezone = ?, next_at = ?,
      quiet_start = ?, quiet_end = ?, check_in = ?,
      watch_hash = CASE WHEN COALESCE(watch, '') = COALESCE(?, '') THEN watch_hash END,
      watch_text = CASE WHEN COALESCE(watch, '') = COALESCE(?, '') THEN watch_text END,
      watch = ?
      WHERE id = ?`,
    routine.name,
    routine.prompt,
    JSON.stringify(routine.schedule),
    routine.timezone,
    nextAt,
    routine.quietHours?.start ?? null,
    routine.quietHours?.end ?? null,
    routine.checkIn ? 1 : 0,
    watch,
    watch,
    watch,
    id,
  )
}

/** What a watch check saw: the page's text and its hash, kept for the next comparison. */
export function setWatchState(
  storage: DurableObjectStorage,
  id: number,
  state: { hash: string; text: string; at: number },
): void {
  storage.sql.exec(
    "UPDATE routines SET watch_hash = ?, watch_text = ?, checked_at = ? WHERE id = ?",
    state.hash,
    state.text,
    state.at,
    id,
  )
}

export function setRoutineNext(storage: DurableObjectStorage, id: number, nextAt: number | null) {
  storage.sql.exec("UPDATE routines SET next_at = ? WHERE id = ?", nextAt, id)
}

export function setRoutinePaused(storage: DurableObjectStorage, id: number, paused: boolean) {
  storage.sql.exec("UPDATE routines SET paused = ? WHERE id = ?", paused ? 1 : 0, id)
}

export function markRoutineRun(storage: DurableObjectStorage, id: number, at: number) {
  storage.sql.exec("UPDATE routines SET last_run_at = ? WHERE id = ?", at, id)
}

export function deleteRoutine(storage: DurableObjectStorage, id: number) {
  storage.sql.exec("DELETE FROM routines WHERE id = ?", id)
}
