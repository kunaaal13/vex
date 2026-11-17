import { nextCheckAt, validateCheckSettings } from "@vex/core/commitments/checks"
import {
  changeCommitment,
  commitmentChanges,
  HISTORY_LIMIT,
  RECENT_CLOSED_LIMIT,
} from "@vex/core/commitments/lifecycle"
import {
  Commitment,
  type CommitmentEvent,
  CommitmentField,
  type ChangeCommitmentInput,
  type CommitmentActor,
  type ProposeCommitmentInput,
} from "@vex/core/protocol/commitments"
import { errorMessage } from "@vex/core/shared/errors"
import { isUndefined } from "@vex/core/shared/guards"
import {
  CommitmentCommandRow,
  CommitmentEventRow,
  CommitmentRow,
} from "@vex/server/database/user-hub"
import { z } from "zod"

/** A stored snapshot, or `null` (logged by id) when the row no longer parses. */
function readSnapshot(json: string, id: string): Commitment | null {
  try {
    const parsed = Commitment.safeParse(JSON.parse(json))

    if (parsed.success) return parsed.data
  } catch (cause) {
    console.error(`Commitment ${id}: ${errorMessage(cause, "snapshot is not JSON")}`)

    return null
  }

  console.error(`Commitment ${id}: snapshot does not match the Commitment schema`)

  return null
}

function readRows(rows: readonly unknown[]): Commitment[] {
  return rows.flatMap((row) => {
    const parsed = CommitmentRow.safeParse(row)

    if (!parsed.success) {
      console.error("Commitment row does not match CommitmentRow; skipped")

      return []
    }

    const snapshot = readSnapshot(parsed.data.snapshot, parsed.data.id)

    return snapshot ? [snapshot] : []
  })
}

/**
 * Every open commitment plus the newest `RECENT_CLOSED_LIMIT` closed ones, newest first, for one
 * bot or all. Unreadable rows are skipped (and logged), never fatal to the list.
 */
export function listCommitments(
  storage: DurableObjectStorage,
  filter: { botId?: number } = {},
): Commitment[] {
  const bindings = isUndefined(filter.botId) ? [] : [filter.botId]
  const owner = bindings.length > 0 ? "AND bot_id = ?" : ""

  const open = storage.sql
    .exec(
      `SELECT * FROM commitments WHERE status = 'open' ${owner} ORDER BY updated_at DESC`,
      ...bindings,
    )
    .toArray()

  const closed = storage.sql
    .exec(
      `SELECT * FROM commitments WHERE status != 'open' ${owner} ORDER BY updated_at DESC LIMIT ?`,
      ...bindings,
      RECENT_CLOSED_LIMIT,
    )
    .toArray()

  return readRows([...open, ...closed]).toSorted((a, b) => b.updatedAt - a.updatedAt)
}

/** One commitment of this user, or `null` when it is missing or its row no longer parses. */
export function findCommitment(storage: DurableObjectStorage, id: string): Commitment | null {
  const row = storage.sql.exec("SELECT * FROM commitments WHERE id = ?", id).toArray()[0]

  return row ? (readRows([row])[0] ?? null) : null
}

/** Reads a user-owned commitment; storage belongs to exactly one UserHub. */
export function getCommitment(storage: DurableObjectStorage, id: string): Commitment {
  const item = findCommitment(storage, id)

  if (!item) throw new Error("Commitment not found.")

  return item
}

/** Newest history entries for the detail view, bounded to `HISTORY_LIMIT`. Unreadable ones are skipped. */
export function commitmentHistory(storage: DurableObjectStorage, id: string): CommitmentEvent[] {
  return storage.sql
    .exec(
      "SELECT * FROM commitment_events WHERE commitment_id = ? ORDER BY seq DESC LIMIT ?",
      id,
      HISTORY_LIMIT,
    )
    .toArray()
    .flatMap((raw) => {
      const row = CommitmentEventRow.safeParse(raw).data
      const snapshot = row ? readSnapshot(row.snapshot, `${id}#${row.seq}`) : null

      if (!row || !snapshot) return []

      const changes = readChanges(row.changes)

      return [{ seq: row.seq, at: row.at, actor: row.actor, action: row.action, changes, snapshot }]
    })
}

function readChanges(json: string): CommitmentField[] {
  try {
    return z.array(CommitmentField).catch([]).parse(JSON.parse(json))
  } catch {
    return []
  }
}

/**
 * A completed bot command's result, so replaying an approved tool call is harmless. Read from
 * `commitment_commands`, which history trimming never touches.
 */
function previousResult(storage: DurableObjectStorage, key: string): Commitment | null {
  const row = storage.sql
    .exec("SELECT * FROM commitment_commands WHERE command_key = ?", key)
    .toArray()[0]

  if (!row) return null

  const parsed = CommitmentCommandRow.safeParse(row).data
  const snapshot = parsed ? readSnapshot(parsed.snapshot, parsed.commitment_id) : null

  if (!snapshot) throw new Error("This tool call's earlier result is unreadable. Try a new call.")

  return snapshot
}

/**
 * Writes a commitment's new snapshot, its history entry (with the fields it changed) and trims
 * history, in the caller's transaction. A running check started on an older revision is superseded:
 * its report can no longer apply.
 */
export function saveCommitment(
  storage: DurableObjectStorage,
  before: Commitment | null,
  snapshot: Commitment,
  actor: string,
  action: string,
  key: string,
): void {
  const json = JSON.stringify(snapshot)

  storage.sql.exec(
    `INSERT INTO commitments (id, bot_id, status, waiting_on, updated_at, snapshot) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET bot_id = excluded.bot_id, status = excluded.status,
       waiting_on = excluded.waiting_on, updated_at = excluded.updated_at, snapshot = excluded.snapshot`,
    snapshot.id,
    snapshot.botId,
    snapshot.status,
    snapshot.waitingOn,
    snapshot.updatedAt,
    json,
  )
  storage.sql.exec(
    "INSERT INTO commitment_events (commitment_id, at, actor, action, command_key, changes, snapshot) VALUES (?, ?, ?, ?, ?, ?, ?)",
    snapshot.id,
    snapshot.updatedAt,
    actor,
    action,
    key,
    JSON.stringify(commitmentChanges(before, snapshot)),
    json,
  )
  storage.sql.exec(
    `UPDATE commitment_checks SET state = 'superseded', finished_at = ?
      WHERE commitment_id = ? AND state = 'running' AND revision != ?`,
    snapshot.updatedAt,
    snapshot.id,
    snapshot.revision,
  )
  // History is bounded: drop entries older than the newest HISTORY_LIMIT for this commitment.
  storage.sql.exec(
    `DELETE FROM commitment_events WHERE commitment_id = ? AND seq <= (
       SELECT seq FROM commitment_events WHERE commitment_id = ? ORDER BY seq DESC LIMIT 1 OFFSET ?)`,
    snapshot.id,
    snapshot.id,
    HISTORY_LIMIT,
  )
}

/** How long a bot command's result is kept for replays: far past any CLI resend. */
export const COMMAND_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/** Drops bot command results older than `COMMAND_RETENTION_MS`; the hub's daily sweep calls it. */
export function pruneCommitmentCommands(storage: DurableObjectStorage, now: number): void {
  storage.sql.exec(
    "DELETE FROM commitment_commands WHERE created_at < ?",
    now - COMMAND_RETENTION_MS,
  )
}

/** Keeps a bot command's result for replays; never trimmed with history (see `pruneCommitmentCommands`). */
function rememberCommand(storage: DurableObjectStorage, key: string, snapshot: Commitment): void {
  storage.sql.exec(
    "INSERT INTO commitment_commands (command_key, commitment_id, snapshot, created_at) VALUES (?, ?, ?, ?)",
    key,
    snapshot.id,
    JSON.stringify(snapshot),
    snapshot.updatedAt,
  )
}

/** Deterministic command identity is supplied by the BotAgent, not by the model. */
export function commitmentCommandKey(actor: CommitmentActor): string {
  return `bot:${actor.botId}:${actor.threadId}:${actor.turnId}:${actor.callId}`
}

/** Creates exactly one commitment per approved tool call. */
export function createCommitment(
  storage: DurableObjectStorage,
  input: ProposeCommitmentInput,
  actor: CommitmentActor,
  now: number,
): Commitment {
  return storage.transactionSync(() => {
    const key = commitmentCommandKey(actor)
    const previous = previousResult(storage, key)

    if (previous) return previous

    const schedule = input.schedule ?? null
    const checkPrompt = input.checkPrompt ?? ""
    const timezone = input.timezone ?? "UTC"

    validateCheckSettings({ checkPrompt, schedule, timezone })

    const created = Commitment.parse({
      ...input,
      checkPrompt,
      schedule,
      timezone,
      id: crypto.randomUUID(),
      botId: actor.botId,
      threadId: actor.threadId,
      status: "open",
      note: schedule
        ? "Tracking started. The bot checks on the approved schedule."
        : "Tracking started. Add a check schedule to have the bot check on its own.",
      evidence: "",
      revision: 1,
      createdAt: now,
      updatedAt: now,
    })

    const snapshot = { ...created, nextCheckAt: nextCheckAt(created, now) }

    saveCommitment(storage, null, snapshot, `bot:${actor.botId}`, "create", key)
    rememberCommand(storage, key, snapshot)

    return snapshot
  })
}

/** Applies revision-checked changes and records provenance atomically. Bots may update only their own work. */
export function updateCommitment(
  storage: DurableObjectStorage,
  input: ChangeCommitmentInput,
  actor: CommitmentActor | null,
  now: number,
): { before: Commitment; after: Commitment; replay: boolean } {
  return storage.transactionSync(() => {
    const before = getCommitment(storage, input.id)

    if (actor && before.botId !== actor.botId)
      throw new Error("Only the responsible bot can update this commitment.")

    // Only a bot's tool call can be replayed; a user change is guarded by its revision alone.
    const previous = actor ? previousResult(storage, commitmentCommandKey(actor)) : null

    if (previous && previous.id !== input.id)
      throw new Error("This tool call already changed a different commitment.")

    if (previous) return { before, after: previous, replay: true }

    const changed = changeCommitment(before, input, actor ? "bot" : "user", now)
    const after = { ...changed, nextCheckAt: nextCheckAt(changed, now) }
    const key = actor ? commitmentCommandKey(actor) : `user:${input.id}:${input.revision}`

    saveCommitment(storage, before, after, actor ? `bot:${actor.botId}` : "user", input.action, key)

    if (actor) rememberCommand(storage, key, after)

    return { before, after, replay: false }
  })
}
