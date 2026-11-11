import type {
  ChangeCommitmentInput,
  Commitment,
  CommitmentField,
  EditCommitmentInput,
} from "@kriyabot/protocol/commitments"

import { nextCheckAt, resolvedBy } from "./checks"

/** Closed commitments a list carries beside every open one, newest first. */
export const RECENT_CLOSED_LIMIT = 50

/** History entries kept per commitment; older ones (and their command keys) are dropped. */
export const HISTORY_LIMIT = 100

/** Validates a change without I/O. Stale checks cannot close work the user has changed. */
export function changeCommitment(
  current: Commitment,
  input: ChangeCommitmentInput,
  actor: "user" | "bot",
  now: number,
): Commitment {
  if (current.revision !== input.revision)
    throw new Error("This commitment changed. Refresh and try again.")

  if (input.action === "reopen") {
    if (actor !== "user") throw new Error("Only you can reopen a commitment.")

    if (current.status === "open") throw new Error("This commitment is already open.")
  } else if (current.status !== "open") {
    throw new Error("This commitment is closed. Reopen it before changing it.")
  }

  if (actor === "bot" && input.action === "cancel") throw new Error("Only you can cancel tracking.")

  if (actor === "bot" && input.action === "resolve" && !input.evidence.trim()) {
    throw new Error("Include evidence showing how the completion condition was met.")
  }

  const changed: Commitment = {
    ...current,
    status: statusAfter(current.status, input.action),
    waitingOn: input.waitingOn ?? current.waitingOn,
    note: input.note,
    // An update without new evidence keeps the evidence already recorded.
    evidence: input.evidence || current.evidence,
    // Whatever the user does answers a proposed resolution.
    resolveProposed: actor === "user" ? false : current.resolveProposed,
    revision: current.revision + 1,
    updatedAt: now,
  }

  // With "ask before closing", the bot only proposes: the user resolves.
  if (actor === "bot" && input.action === "resolve")
    return resolvedBy({ ...changed, status: "open" })

  return changed
}

function statusAfter(
  status: Commitment["status"],
  action: ChangeCommitmentInput["action"],
): Commitment["status"] {
  if (action === "reopen") return "open"

  if (action === "resolve") return "resolved"

  if (action === "cancel") return "cancelled"

  return status
}

/** Repeated observations stay in history but do not warrant another push. */
export function commitmentNoticeNeeded(before: Commitment, after: Commitment): boolean {
  if (before.status !== after.status) return after.status === "resolved"

  return after.status === "open" && after.waitingOn === "user" && before.waitingOn !== "user"
}

/** Fields that differ between two snapshots; history stores them beside each snapshot. */
export function commitmentChanges(before: Commitment | null, after: Commitment): CommitmentField[] {
  const created: CommitmentField[] = ["status", "waitingOn", "note", "evidence"]

  if (!before) return created

  const fields: CommitmentField[] = [...created, "title", "condition", "botId", "quietHours"]

  return fields.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]))
}

/**
 * The user's edit of an open commitment (`EditCommitmentInput`), as its next revision. A new
 * responsible bot takes it over in `threadId` (its chat for the commitment) with a clean failure
 * count, so checks that paused because the old bot kept failing start again.
 */
export function editedCommitment(
  before: Commitment,
  input: EditCommitmentInput,
  threadId: number | null,
  now: number,
): Commitment {
  if (before.revision !== input.revision) {
    throw new Error("This commitment changed. Reopen it and try again.")
  }

  if (before.status !== "open") throw new Error("Reopen this commitment to edit it.")

  const reassigned = input.botId !== undefined && input.botId !== before.botId

  if (reassigned && threadId === null) throw new Error("The new bot has no chat for it yet.")

  const failurePause = before.checksPaused && before.pausedReason !== null

  const after: Commitment = {
    ...before,
    title: input.title ?? before.title,
    condition: input.condition ?? before.condition,
    quietHours: input.quietHours === undefined ? before.quietHours : input.quietHours,
    ...(reassigned && threadId !== null
      ? {
          botId: input.botId ?? before.botId,
          threadId,
          failures: 0,
          checksPaused: failurePause ? false : before.checksPaused,
          pausedReason: null,
        }
      : {}),
    revision: before.revision + 1,
    updatedAt: now,
  }

  // A takeover may resume checks paused by failures: plan the next one.
  return reassigned ? { ...after, nextCheckAt: nextCheckAt(after, now) } : after
}

/**
 * Just before a commitment notice is sent: is what it says still true? A needs-you notice holds
 * while the commitment is open and waiting on the user; a resolution while it stays resolved.
 * Later revisions that keep that state (a repeated observation) do not cancel the notice.
 */
export function commitmentNoticeCurrent(
  current: Commitment | null,
  reason: "needs-you" | "resolved",
): boolean {
  if (!current) return false

  if (reason === "resolved") return current.status === "resolved"

  return current.status === "open" && current.waitingOn === "user"
}
