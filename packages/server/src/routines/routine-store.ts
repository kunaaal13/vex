import { ONCE_DONE } from "@vex/core/routines/run-rules"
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

/** A usage-limit retry; older persisted alarms have no routine identity. */
export interface RoutineLimitRetryPayload {
  id: number
  at: number
  token?: string
  identity?: { threadId: number; createdAt: number }
}

/** The current routine an alarm may run, including its own auto-paused one-off token. */
export function routineForScheduledRun(
  storage: DurableObjectStorage,
  { id, identity, token }: Pick<RoutineLimitRetryPayload, "id" | "identity" | "token">,
): RoutineRow | null {
  const row = routineRow(storage, id)

  if (!row) return null

  if (identity && (row.thread_id !== identity.threadId || row.created_at !== identity.createdAt)) {
    return null
  }

  if (token) return row.paused_reason === ONCE_DONE && row.limit_retry_token === token ? row : null

  return row.paused === 1 ? null : row
}

/** Compares scheduling and run inputs, not counters or watch results written by the callback. */
export function scheduledRoutineConfigMatches(
  expected: RoutineRow,
  current: RoutineRow | null,
  expectedNext: number | null,
): boolean {
  return (
    current !== null &&
    current.next_at === expectedNext &&
    current.name === expected.name &&
    current.prompt === expected.prompt &&
    current.schedule === expected.schedule &&
    current.timezone === expected.timezone &&
    current.watch === expected.watch &&
    current.quiet_start === expected.quiet_start &&
    current.quiet_end === expected.quiet_end &&
    current.check_in === expected.check_in &&
    current.stop_when === expected.stop_when &&
    current.missed === expected.missed &&
    current.on_limit === expected.on_limit
  )
}

type RoutineIdentity = Pick<RoutineRow, "id" | "thread_id" | "created_at">

const ROUTINE_IDENTITY = "id = ? AND thread_id = ? AND created_at = ?"

function routineIdentityBindings(row: RoutineIdentity) {
  return [row.id, row.thread_id, row.created_at] as const
}

/** Whether the same routine still owns this row, even when SQLite may reuse its id. */
export function routineIdentityCurrent(
  storage: DurableObjectStorage,
  expected: RoutineIdentity,
): boolean {
  const rows = storage.sql
    .exec(`SELECT 1 FROM routines WHERE ${ROUTINE_IDENTITY}`, ...routineIdentityBindings(expected))
    .toArray()

  return rows.length > 0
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

type WatchSnapshot = RoutineIdentity &
  Pick<RoutineRow, "watch" | "watch_hash" | "watch_text" | "checked_at">

const WATCH_SNAPSHOT = `${ROUTINE_IDENTITY} AND watch IS ?
  AND watch_hash IS ? AND watch_text IS ? AND checked_at IS ?`

function watchSnapshotBindings(row: WatchSnapshot) {
  return [
    ...routineIdentityBindings(row),
    row.watch,
    row.watch_hash,
    row.watch_text,
    row.checked_at,
  ] as const
}

/** Whether this exact watch source and baseline still belong to the same routine. */
export function watchStateCurrent(storage: DurableObjectStorage, expected: WatchSnapshot): boolean {
  const rows = storage.sql
    .exec(`SELECT 1 FROM routines WHERE ${WATCH_SNAPSHOT}`, ...watchSnapshotBindings(expected))
    .toArray()

  return rows.length > 0
}

/** Saves the checked baseline only if the watch and its previous baseline still match. */
export function setWatchState(
  storage: DurableObjectStorage,
  expected: WatchSnapshot,
  state: { hash: string; text: string; at: number },
): boolean {
  const updated = storage.sql.exec(
    `UPDATE routines SET watch_hash = ?, watch_text = ?, checked_at = ? WHERE ${WATCH_SNAPSHOT}`,
    state.hash,
    state.text,
    state.at,
    ...watchSnapshotBindings(expected),
  )

  return updated.rowsWritten === 1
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

/** Claims the recovery marker before a run begins. A replay cannot claim the same active marker. */
export function claimRunClientId(
  storage: DurableObjectStorage,
  expected: RoutineIdentity,
  clientId: string,
): boolean {
  const updated = storage.sql.exec(
    `UPDATE routines SET run_client_id = ? WHERE ${ROUTINE_IDENTITY} AND run_client_id IS NULL`,
    clientId,
    ...routineIdentityBindings(expected),
  )

  return updated.rowsWritten === 1
}

/** Clears only the matching routine's own run marker, never a replacement or newer run. */
export function clearRunClientId(
  storage: DurableObjectStorage,
  expected: RoutineIdentity,
  clientId: string,
): boolean {
  const updated = storage.sql.exec(
    `UPDATE routines SET run_client_id = NULL WHERE ${ROUTINE_IDENTITY} AND run_client_id = ?`,
    ...routineIdentityBindings(expected),
    clientId,
  )

  return updated.rowsWritten === 1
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
