import {
  type LimitPolicy,
  type MissedRunPolicy,
  type QuietHours,
  type Routine,
  RoutineRun,
  RoutineSchedule,
  RoutineWatch,
} from "@vex/core/routines/schema"
import { isString } from "@vex/core/utils/guards"
import type { z } from "zod"

import { RoutineRow } from "../database/bot-agent"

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
  missed?: MissedRunPolicy | undefined
  onLimit?: LimitPolicy | undefined
}

/** A row's quiet hours, when both ends are set. */
export function quietHoursOf(row: RoutineRow): QuietHours | null {
  return row.quiet_start && row.quiet_end ? { start: row.quiet_start, end: row.quiet_end } : null
}

/** A JSON cell parsed against its schema, or null when it is not readable JSON of that type. */
function jsonCell<T>(schema: z.ZodType<T>, cell: string): T | null {
  try {
    return schema.safeParse(JSON.parse(cell)).data ?? null
  } catch {
    return null
  }
}

/**
 * A stored routine as the app shows it. An unreadable watch reads as none; an unreadable schedule
 * throws, since the routine cannot run without one (`readableRoutines` skips such rows in lists).
 */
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
    schedule: storedSchedule(row),
    timezone: row.timezone,
    paused: row.paused === 1,
    watch: row.watch ? jsonCell(RoutineWatch, row.watch) : null,
    quietHours: quietHoursOf(row),
    checkIn: row.check_in === 1,
    checkedAt: row.checked_at,
    threadId: row.thread_id,
    nextAt: row.paused === 1 ? null : row.next_at,
    lastRunAt: row.last_run_at,
    stopWhen: row.stop_when,
    pausedReason: row.paused === 1 ? row.paused_reason : null,
    missed: row.missed,
    onLimit: row.on_limit,
    runs: [...runs],
  }
}

function storedSchedule(row: RoutineRow): RoutineSchedule {
  const schedule = jsonCell(RoutineSchedule, row.schedule)

  if (!schedule) throw new Error(`Routine ${row.id} has an unreadable schedule`)

  return schedule
}

/** Every routine whose stored schedule is readable, oldest first, with its runs. */
export function readableRoutines(storage: DurableObjectStorage, botId: number): Routine[] {
  return routineRows(storage).flatMap((row) => {
    if (!jsonCell(RoutineSchedule, row.schedule)) {
      console.error("Skipped a routine with an unreadable schedule")

      return []
    }

    return [toRoutine(row, botId, routineRuns(storage, row.id))]
  })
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

/** A routine's runs, newest first; a row that no longer parses is left out. */
export function routineRuns(storage: DurableObjectStorage, routineId: number): RoutineRun[] {
  return storage.sql
    .exec(
      "SELECT at, outcome, note FROM routine_runs WHERE routine_id = ? ORDER BY id DESC",
      routineId,
    )
    .toArray()
    .flatMap((row) => {
      const run = RoutineRun.safeParse(row)

      return run.success ? [run.data] : []
    })
}

/** What a routine run's own turn shows: an error, a blocked call, and any reason the bot reported. */
export interface RunTurnFacts {
  failed: boolean
  blocked: boolean
  reportedFailure: string | null
}

/**
 * Whether one turn ended in an error and whether its gate blocked or denied anything, read from the
 * turn's own permission audits. Keyed by the run's own turn id, so a user message or a retry in the
 * same chat never stands in for it.
 */
export function runTurnFacts(storage: DurableObjectStorage, turnId: number): RunTurnFacts {
  const row = storage.sql
    .exec<{ failed: number; blocked: number; reported: string | null }>(
      `SELECT
        EXISTS (SELECT 1 FROM turns WHERE id = ? AND outcome = 'error') AS failed,
        EXISTS (SELECT 1 FROM permission_audits WHERE turn_id = ?
          AND verdict IN ('deny_with_alternative', 'hard_block')) AS blocked,
        (SELECT json_extract(payload, '$.input.reason') FROM events
          WHERE turn_id = ? AND type = 'tool_start'
            AND json_extract(payload, '$.name') = 'routine_report_failure'
          ORDER BY seq DESC LIMIT 1) AS reported`,
      turnId,
      turnId,
      turnId,
    )
    .one()

  return {
    failed: row.failed === 1,
    blocked: row.blocked === 1,
    reportedFailure: isString(row.reported) ? row.reported.slice(0, 300) : null,
  }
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
    "UPDATE routines SET paused = 1, paused_reason = ?, next_at = NULL, limit_retry_token = NULL WHERE id = ?",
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
          stop_when, thread_id, next_at, created_at, missed, on_limit)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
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
      routine.missed ?? "skip",
      routine.onLimit ?? "wait",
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
      quiet_start = ?, quiet_end = ?, check_in = ?, stop_when = ?, missed = COALESCE(?, missed), on_limit = COALESCE(?, on_limit), failures = 0,
      watch_hash = CASE WHEN COALESCE(watch, '') = COALESCE(?, '') THEN watch_hash END,
      watch_text = CASE WHEN COALESCE(watch, '') = COALESCE(?, '') THEN watch_text END,
      watch = ?, limit_retry_token = NULL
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
    // Absent keeps the routine's setting (Vector and the bot's own edits do not send it).
    routine.missed ?? null,
    routine.onLimit ?? null,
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
    "UPDATE routines SET paused = ?, paused_reason = NULL, failures = 0, limit_retry_token = NULL WHERE id = ?",
    paused ? 1 : 0,
    id,
  )
}

/** A routine's run in flight (its client id, before the turn starts), or null once it is logged. */
export function setRunClientId(storage: DurableObjectStorage, id: number, clientId: string | null) {
  storage.sql.exec("UPDATE routines SET run_client_id = ? WHERE id = ?", clientId, id)
}

/** Routines with a run still in flight: after a restart, runs the restart cut off. */
export function runsInFlight(storage: DurableObjectStorage): RoutineRow[] {
  return storage.sql
    .exec("SELECT * FROM routines WHERE run_client_id IS NOT NULL")
    .toArray()
    .map((row) => RoutineRow.parse(row))
}

export function markRoutineRun(storage: DurableObjectStorage, id: number, at: number) {
  storage.sql.exec("UPDATE routines SET last_run_at = ? WHERE id = ?", at, id)
}

/** Deletes a routine and its run log: a later routine can reuse the id and must start clean. */
export function deleteRoutine(storage: DurableObjectStorage, id: number) {
  storage.sql.exec("DELETE FROM routine_runs WHERE routine_id = ?", id)
  storage.sql.exec("DELETE FROM routines WHERE id = ?", id)
}
