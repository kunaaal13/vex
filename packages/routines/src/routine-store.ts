import { RoutineRow } from "@kriyabot/database/bot-agent"
import { type Routine, RoutineSchedule } from "@kriyabot/protocol/routines"

/** A BotAgent's routines in its SQLite. */

export function toRoutine(row: RoutineRow, botId: number): Routine {
  return {
    id: row.id,
    botId,
    name: row.name,
    prompt: row.prompt,
    schedule: RoutineSchedule.parse(JSON.parse(row.schedule)),
    timezone: row.timezone,
    paused: row.paused === 1,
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
  routine: { name: string; prompt: string; schedule: RoutineSchedule; timezone: string },
  threadId: number,
  nextAt: number,
  now: number,
): number {
  const [row] = storage.sql
    .exec(
      `INSERT INTO routines (name, prompt, schedule, timezone, thread_id, next_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      routine.name,
      routine.prompt,
      JSON.stringify(routine.schedule),
      routine.timezone,
      threadId,
      nextAt,
      now,
    )
    .toArray()

  return RoutineRow.pick({ id: true }).parse(row).id
}

export function updateRoutine(
  storage: DurableObjectStorage,
  id: number,
  routine: { name: string; prompt: string; schedule: RoutineSchedule; timezone: string },
  nextAt: number,
): void {
  storage.sql.exec(
    "UPDATE routines SET name = ?, prompt = ?, schedule = ?, timezone = ?, next_at = ? WHERE id = ?",
    routine.name,
    routine.prompt,
    JSON.stringify(routine.schedule),
    routine.timezone,
    nextAt,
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
