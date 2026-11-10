import {
  Commitment,
  CommitmentEvent,
  type ChangeCommitmentInput,
  type CommitmentActor,
  type ProposeCommitmentInput,
} from "@kriyabot/protocol/commitments"

import { changeCommitment } from "./lifecycle"

/** Current projections, newest first. Closed items remain available in history. */
export function listCommitments(storage: DurableObjectStorage): Commitment[] {
  return storage.sql
    .exec<{ snapshot: string }>("SELECT snapshot FROM commitments ORDER BY updated_at DESC")
    .toArray()
    .map((row) => Commitment.parse(JSON.parse(row.snapshot)))
}

/** Reads a user-owned commitment; storage belongs to exactly one UserHub. */
export function getCommitment(storage: DurableObjectStorage, id: string): Commitment {
  const row = storage.sql
    .exec<{ snapshot: string }>("SELECT snapshot FROM commitments WHERE id = ?", id)
    .toArray()[0]

  if (!row) throw new Error("Commitment not found.")

  return Commitment.parse(JSON.parse(row.snapshot))
}

/** Newest lifecycle entries for the detail view, bounded to 100. */
export function commitmentHistory(storage: DurableObjectStorage, id: string): CommitmentEvent[] {
  return storage.sql
    .exec<{ seq: number; at: number; actor: string; action: string; snapshot: string }>(
      "SELECT seq, at, actor, action, snapshot FROM commitment_events WHERE commitment_id = ? ORDER BY seq DESC LIMIT 100",
      id,
    )
    .toArray()
    .map((row) => CommitmentEvent.parse({ ...row, snapshot: JSON.parse(row.snapshot) }))
}

/** A completed command's result, so replaying an approved tool call is harmless. */
function previousResult(storage: DurableObjectStorage, key: string): Commitment | null {
  const row = storage.sql
    .exec<{ snapshot: string }>("SELECT snapshot FROM commitment_events WHERE command_key = ?", key)
    .toArray()[0]

  return row ? Commitment.parse(JSON.parse(row.snapshot)) : null
}

function persist(
  storage: DurableObjectStorage,
  snapshot: Commitment,
  actor: string,
  action: string,
  key: string,
): void {
  const json = JSON.stringify(snapshot)

  storage.sql.exec(
    "INSERT INTO commitments (id, bot_id, updated_at, snapshot) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, snapshot = excluded.snapshot",
    snapshot.id,
    snapshot.botId,
    snapshot.updatedAt,
    json,
  )
  storage.sql.exec(
    "INSERT INTO commitment_events (commitment_id, at, actor, action, command_key, snapshot) VALUES (?, ?, ?, ?, ?, ?)",
    snapshot.id,
    snapshot.updatedAt,
    actor,
    action,
    key,
    json,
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

    const snapshot: Commitment = {
      ...input,
      id: crypto.randomUUID(),
      botId: actor.botId,
      threadId: actor.threadId,
      status: "open",
      note: "Tracking started. Automatic checks are not enabled yet.",
      evidence: "",
      revision: 1,
      createdAt: now,
      updatedAt: now,
    }

    persist(storage, snapshot, `bot:${actor.botId}`, "create", key)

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

    const key = actor ? commitmentCommandKey(actor) : `user:${input.id}:${input.revision}`

    const previous = previousResult(storage, key)

    if (actor && previous) return { before, after: previous, replay: true }

    const after = changeCommitment(before, input, actor ? "bot" : "user", now)

    persist(storage, after, actor ? `bot:${actor.botId}` : "user", input.action, key)

    return { before, after, replay: false }
  })
}
