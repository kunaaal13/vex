import type { EngineFailure } from "@vex/core/protocol/engine-status"
import { EngineFailureRow } from "@vex/server/database/user-hub"

/** Engines a turn recently failed on, in the UserHub's SQLite (`engine_failures`), for every bot. */

/** The failures still cooling down at `now`; older ones are deleted on the way. */
export function engineFailures(storage: DurableObjectStorage, now: number): EngineFailure[] {
  storage.sql.exec("DELETE FROM engine_failures WHERE until <= ?", now)

  return storage.sql
    .exec("SELECT * FROM engine_failures ORDER BY at")
    .toArray()
    .map((raw) => {
      const row = EngineFailureRow.parse(raw)

      return {
        engineId: row.engine_id,
        model: row.model,
        reason: row.reason,
        at: row.at,
        until: row.until,
      }
    })
}

/** Records a failure, replacing the engine and model's earlier one. */
export function noteEngineFailure(storage: DurableObjectStorage, failure: EngineFailure): void {
  storage.sql.exec(
    `INSERT INTO engine_failures (engine_id, model, reason, at, until) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (engine_id, model) DO UPDATE SET reason = excluded.reason, at = excluded.at,
      until = excluded.until`,
    failure.engineId,
    failure.model,
    failure.reason,
    failure.at,
    failure.until,
  )
}

/** Forgets an engine's failures: a turn just got through on it. */
export function clearEngineFailures(storage: DurableObjectStorage, engineId: string): void {
  storage.sql.exec("DELETE FROM engine_failures WHERE engine_id = ?", engineId)
}
