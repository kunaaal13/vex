import { RuleRow } from "@vex/server/database/bot-agent"

/** Saved rules as a map from action class to mode, for `decide`. */
export function rulesOf(storage: DurableObjectStorage): Map<string, RuleRow["mode"]> {
  const rows = storage.sql
    .exec("SELECT * FROM rules")
    .toArray()
    .map((row) => RuleRow.parse(row))

  return new Map(rows.map((row) => [row.action_class, row.mode]))
}

/** Saves or replaces the approval rule for an action class. */
export function saveRule(
  storage: DurableObjectStorage,
  actionClass: string,
  mode: RuleRow["mode"],
  now: number,
): void {
  storage.sql.exec(
    `INSERT INTO rules (action_class, mode, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (action_class) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`,
    actionClass,
    mode,
    now,
  )
}

/** Removes the saved approval rule for an action class. */
export function deleteRule(storage: DurableObjectStorage, actionClass: string): void {
  storage.sql.exec("DELETE FROM rules WHERE action_class = ?", actionClass)
}
