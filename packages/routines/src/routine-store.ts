import { RoutineRow } from "@kriyabot/database/bot-agent"
import {
  type QuietHours,
  type Routine,
  RoutineRun,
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
  stopWhen?: string | null | undefined
}

/** A row's quiet hours, when both ends are set. */
export function quietHoursOf(row: RoutineRow): QuietHours | null {
  return row.quiet_start && row.quiet_end ? { start: row.quiet_start, end: row.quiet_end } : null
}

export function toRoutine(
  row: RoutineRow,
  botId: number,
  runs: readonly RoutineRun[] = [],
): Routine {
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
    stopWhen: row.stop_when,
    pausedReason: row.paused === 1 ? row.paused_reason : null,
    runs: [...runs],
  }
}

/** How many runs each routine keeps. */
export const RUNS_KEPT = 20

/** Records one run's outcome and keeps the newest `RUNS_KEPT`. */
export function recordRoutineRun(
  storage: DurableObjectStorage,
  routineId: number,
  run: RoutineRun,
): void {
  storage.sql.exec(
    "INSERT INTO routine_runs (routine_id, at, outcome, note) VALUES (?, ?, ?, ?)",
    routineId,
    run.at,
    run.outcome,
    run.note,
  )
  storage.sql.exec(
    `DELETE FROM routine_runs WHERE routine_id = ? AND id NOT IN
      (SELECT id FROM routine_runs WHERE routine_id = ? ORDER BY id DESC LIMIT ?)`,
    routineId,
    routineId,
    RUNS_KEPT,
  )
}

/** A routine's runs, newest first. */
export function routineRuns(storage: DurableObjectStorage, routineId: number): RoutineRun[] {
  return storage.sql
    .exec(
      "SELECT at, outcome, note FROM routine_runs WHERE routine_id = ? ORDER BY id DESC",
      routineId,
    )
    .toArray()
    .map((row) => RoutineRun.parse(row))
}

/** Counts a failed run (or resets the count on success); returns the new count. */
export function setRoutineFailures(
  storage: DurableObjectStorage,
  id: number,
  failed: boolean,
): number {
  return storage.sql
    .exec<{ failures: number }>(
      "UPDATE routines SET failures = CASE WHEN ? THEN failures + 1 ELSE 0 END WHERE id = ? RETURNING failures",
      failed ? 1 : 0,
      id,
    )
    .one().failures
}

/** Pauses a routine on its own account (finished, or failing), saying why. */
export function pauseRoutineWithReason(
  storage: DurableObjectStorage,
  id: number,
  reason: string,
): void {
  storage.sql.exec(
    "UPDATE routines SET paused = 1, paused_reason = ?, next_at = NULL WHERE id = ?",
    reason,
    id,
  )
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
          stop_when, thread_id, next_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      routine.name,
      routine.prompt,
      JSON.stringify(routine.schedule),
      routine.timezone,
      routine.watch ? JSON.stringify(routine.watch) : null,
      routine.quietHours?.start ?? null,
      routine.quietHours?.end ?? null,
      routine.checkIn ? 1 : 0,
      routine.stopWhen || null,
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
      quiet_start = ?, quiet_end = ?, check_in = ?, stop_when = ?, failures = 0,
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
    routine.stopWhen || null,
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
  // A user's pause or resume replaces any reason the routine gave, and starts its failures over.
  storage.sql.exec(
    "UPDATE routines SET paused = ?, paused_reason = NULL, failures = 0 WHERE id = ?",
    paused ? 1 : 0,
    id,
  )
}

export function markRoutineRun(storage: DurableObjectStorage, id: number, at: number) {
  storage.sql.exec("UPDATE routines SET last_run_at = ? WHERE id = ?", at, id)
}

export function deleteRoutine(storage: DurableObjectStorage, id: number) {
  storage.sql.exec("DELETE FROM routines WHERE id = ?", id)
}
