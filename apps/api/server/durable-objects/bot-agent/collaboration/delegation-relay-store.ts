/** A task's deadline also recovers a terminal answer whose immediate relay was not scheduled. */
export function relayAtDeadline(
  storage: DurableObjectStorage,
  taskId: string,
  now: number,
  expiredAnswer: string,
): number | null {
  return storage.transactionSync(() => {
    storage.sql.exec(
      `UPDATE delegations SET status = 'blocked', answered_at = ?, answer = ?
       WHERE task_id = ? AND status = 'pending'`,
      now,
      expiredAnswer,
      taskId,
    )

    const [task] = storage.sql
      .exec<{ turn_id: number }>(
        "SELECT turn_id FROM delegations WHERE task_id = ? AND relayed_at IS NULL",
        taskId,
      )
      .toArray()

    return task?.turn_id ?? null
  })
}

/** Claims only the ready batch whose results and files the caller prepared. */
export function claimPreparedRelay(
  storage: DurableObjectStorage,
  turnId: number,
  preparedIds: ReadonlySet<string>,
  stamp: number,
): "claimed" | "gone" | "waiting" | "changed" {
  return storage.transactionSync(() => {
    const current = storage.sql
      .exec<{ task_id: string; status: string }>(
        "SELECT task_id, status FROM delegations WHERE turn_id = ? AND relayed_at IS NULL",
        turnId,
      )
      .toArray()

    if (!current.length) return "gone"

    if (current.some((task) => task.status === "pending")) return "waiting"

    if (
      current.length !== preparedIds.size ||
      current.some((task) => !preparedIds.has(task.task_id))
    )
      return "changed"

    storage.sql.exec(
      "UPDATE delegations SET relayed_at = ? WHERE turn_id = ? AND relayed_at IS NULL",
      stamp,
      turnId,
    )

    return "claimed"
  })
}
