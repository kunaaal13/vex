import type {
  ChangeCommitmentInput,
  Commitment,
  CommitmentField,
} from "@kriyabot/protocol/commitments"

import { resolvedBy } from "./checks"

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
  const fields: CommitmentField[] = ["status", "waitingOn", "note", "evidence"]

  if (!before) return fields

  return fields.filter((field) => before[field] !== after[field])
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
