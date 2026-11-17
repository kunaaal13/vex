import {
  applyCheckReport,
  CHECK_LEASE_MS,
  nextCheckAt,
  withCheckSettings,
} from "@vex/core/commitments/checks"
import { editedCommitment } from "@vex/core/commitments/lifecycle"
import type {
  Commitment,
  CommitmentCheck,
  CommitmentReport,
  EditCommitmentInput,
  SetCommitmentChecksInput,
  SnoozeCommitmentInput,
} from "@vex/core/protocol/commitments"
import { CommitmentCheckRow } from "@vex/server/database/user-hub"

import { findCommitment, getCommitment, listCommitments, saveCommitment } from "./store"

/** Checks shown in a commitment's check history, newest first. */
export const CHECK_HISTORY_LIMIT = 50

/** The report a check gets when its turn ended without `commitment_report`. */
const NO_REPORT: CommitmentReport = {
  outcome: "failed",
  note: "The check ended without a report. Open its chat to see what went wrong.",
  evidence: "",
}

function runningCheck(storage: DurableObjectStorage, commitmentId: string) {
  const [row] = storage.sql
    .exec(
      "SELECT * FROM commitment_checks WHERE commitment_id = ? AND state = 'running'",
      commitmentId,
    )
    .toArray()

  return row ? CommitmentCheckRow.parse(row) : null
}

/**
 * Starts a check of `item` at its current revision, or returns the one already running (a second
 * "Check now" never starts another). The check is due at once.
 */
export function claimCheck(
  storage: DurableObjectStorage,
  item: Commitment,
  now: number,
): CommitmentCheckRow {
  return storage.transactionSync(() => {
    const running = runningCheck(storage, item.id)

    if (running) return running

    if (!item.checkPrompt.trim()) throw new Error("Say what the bot should check first.")

    const id = crypto.randomUUID()

    storage.sql.exec(
      `INSERT INTO commitment_checks (id, commitment_id, bot_id, revision, state, started_at, lease_until)
        VALUES (?, ?, ?, ?, 'running', ?, ?)`,
      id,
      item.id,
      item.botId,
      item.revision,
      now,
      now,
    )

    const check = runningCheck(storage, item.id)

    if (!check) throw new Error("The check was not saved")

    return check
  })
}

/**
 * The checks to run now, each leased for `CHECK_LEASE_MS`: scheduled checks that came due (on
 * open, unpaused commitments whose bot `exists`) and running checks whose lease ran out (tried
 * again under the same id, so the bot reuses its turn).
 */
export function dueChecks(
  storage: DurableObjectStorage,
  now: number,
  exists: (botId: number) => boolean,
): CommitmentCheckRow[] {
  return storage.transactionSync(() => {
    for (const item of listCommitments(storage)) {
      const due = item.status === "open" && item.nextCheckAt !== null && item.nextCheckAt <= now

      if (due && exists(item.botId)) claimCheck(storage, item, now)
    }

    const rows = storage.sql
      .exec(
        "SELECT * FROM commitment_checks WHERE state = 'running' AND lease_until <= ? ORDER BY started_at LIMIT 10",
        now,
      )
      .toArray()

    const checks = CommitmentCheckRow.array().parse(rows)

    for (const check of checks) {
      storage.sql.exec(
        "UPDATE commitment_checks SET lease_until = ? WHERE id = ?",
        now + CHECK_LEASE_MS,
        check.id,
      )
    }

    return checks
  })
}

/**
 * Applies a finished check's report (null: the turn ended without one, a failure) to its
 * commitment, once. A check whose commitment moved on (new revision, other bot, closed) is
 * superseded instead. Returns the commitment before and after, or null when nothing changed.
 */
export function finishCheck(
  storage: DurableObjectStorage,
  checkId: string,
  report: CommitmentReport | null,
  threadId: number | null,
  now: number,
): { before: Commitment; after: Commitment } | null {
  return storage.transactionSync(() => {
    const [row] = storage.sql
      .exec("SELECT * FROM commitment_checks WHERE id = ?", checkId)
      .toArray()

    const check = row ? CommitmentCheckRow.parse(row) : null

    if (check?.state !== "running") return null

    const before = findCommitment(storage, check.commitment_id)

    const current =
      before !== null &&
      before.status === "open" &&
      before.revision === check.revision &&
      before.botId === check.bot_id

    if (!current) {
      storage.sql.exec(
        "UPDATE commitment_checks SET state = 'superseded', finished_at = ?, thread_id = ? WHERE id = ?",
        now,
        threadId,
        checkId,
      )

      return null
    }

    const { after, outcome } = applyCheckReport(before, report ?? NO_REPORT, now)
    const used = report ?? NO_REPORT

    storage.sql.exec(
      `UPDATE commitment_checks SET state = 'finished', finished_at = ?, outcome = ?, note = ?,
        evidence = ?, thread_id = ? WHERE id = ?`,
      now,
      outcome,
      used.note,
      used.evidence,
      threadId,
      checkId,
    )
    saveCommitment(
      storage,
      before,
      after,
      `bot:${check.bot_id}`,
      `check:${outcome}`,
      `check:${checkId}`,
    )

    return { before, after }
  })
}

/**
 * Skips a running check without asking its bot (the user paused the bot): the check is logged as
 * skipped with `note`, no failure counts, and the next scheduled check is planned from `now`.
 * Returns the commitment before and after, or null when the check was no longer running.
 */
export function skipCheck(
  storage: DurableObjectStorage,
  checkId: string,
  note: string,
  now: number,
): { before: Commitment; after: Commitment } | null {
  return storage.transactionSync(() => {
    const [row] = storage.sql
      .exec("SELECT * FROM commitment_checks WHERE id = ?", checkId)
      .toArray()

    const check = row ? CommitmentCheckRow.parse(row) : null

    if (check?.state !== "running") return null

    storage.sql.exec(
      "UPDATE commitment_checks SET state = 'skipped', finished_at = ?, note = ? WHERE id = ?",
      now,
      note,
      checkId,
    )

    const before = findCommitment(storage, check.commitment_id)

    if (!before) return null

    const after: Commitment = {
      ...before,
      nextCheckAt: nextCheckAt(before, now),
      revision: before.revision + 1,
      updatedAt: now,
    }

    saveCommitment(
      storage,
      before,
      after,
      `bot:${check.bot_id}`,
      "check:skipped",
      `check:${checkId}`,
    )

    return { before, after }
  })
}

/** Saves the user's check settings for a commitment, revision-checked; returns the new snapshot. */
export function setCommitmentChecks(
  storage: DurableObjectStorage,
  input: SetCommitmentChecksInput,
  now: number,
): Commitment {
  return storage.transactionSync(() => {
    const before = getCommitment(storage, input.id)

    if (before.revision !== input.revision) {
      throw new Error("This commitment changed. Reopen it and try again.")
    }

    if (before.status !== "open") throw new Error("Reopen this commitment to change its checks.")

    const after = withCheckSettings(before, input, now)

    saveCommitment(storage, before, after, "user", "checks", `user:${input.id}:${input.revision}`)

    return after
  })
}

/** Snoozes a commitment's alerts until a time (or clears it), as a new revision. */
export function snoozeCommitment(
  storage: DurableObjectStorage,
  input: SnoozeCommitmentInput,
  now: number,
): Commitment {
  return storage.transactionSync(() => {
    const before = getCommitment(storage, input.id)

    if (before.revision !== input.revision) {
      throw new Error("This commitment changed. Reopen it and try again.")
    }

    const until = input.until !== null && input.until > now ? input.until : null

    const after: Commitment = {
      ...before,
      snoozedUntil: until,
      revision: before.revision + 1,
      updatedAt: now,
    }

    saveCommitment(storage, before, after, "user", "snooze", `user:${input.id}:${input.revision}`)

    return after
  })
}

/**
 * The user's edit (scope, responsible bot, own quiet hours), revision-checked. A check still
 * running on the old revision is superseded, so the old bot's report never lands.
 */
export function editCommitment(
  storage: DurableObjectStorage,
  input: EditCommitmentInput,
  threadId: number | null,
  now: number,
): Commitment {
  return storage.transactionSync(() => {
    const before = getCommitment(storage, input.id)
    const after = editedCommitment(before, input, threadId, now)
    const action = after.botId === before.botId ? "edit" : "reassign"

    saveCommitment(storage, before, after, "user", action, `user:${input.id}:${input.revision}`)

    return after
  })
}

/** A commitment's checks, newest first: running, finished and superseded. */
export function checkHistory(
  storage: DurableObjectStorage,
  commitmentId: string,
): CommitmentCheck[] {
  const rows = storage.sql
    .exec(
      "SELECT * FROM commitment_checks WHERE commitment_id = ? ORDER BY started_at DESC LIMIT ?",
      commitmentId,
      CHECK_HISTORY_LIMIT,
    )
    .toArray()

  return CommitmentCheckRow.array()
    .parse(rows)
    .map((row) => ({
      id: row.id,
      botId: row.bot_id,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      state: row.state,
      outcome: row.outcome,
      note: row.note,
      evidence: row.evidence,
      threadId: row.thread_id,
    }))
}

/**
 * When the hub should next look at checks: the earliest scheduled check of an open, unpaused
 * commitment, or the earliest running check's lease; null when nothing is due ever.
 */
export function nextCheckDue(storage: DurableObjectStorage): number | null {
  const [row] = storage.sql
    .exec<{ due: number | null }>(
      `SELECT MIN(due) AS due FROM (
        SELECT json_extract(snapshot, '$.nextCheckAt') AS due FROM commitments
          WHERE status = 'open' AND json_extract(snapshot, '$.nextCheckAt') IS NOT NULL
        UNION ALL
        SELECT lease_until AS due FROM commitment_checks WHERE state = 'running'
      )`,
    )
    .toArray()

  return row?.due ?? null
}
