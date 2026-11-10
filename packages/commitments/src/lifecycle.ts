import type { ChangeCommitmentInput, Commitment } from "@kriyabot/protocol/commitments"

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

  const status = statusAfter(current.status, input.action)

  return {
    ...current,
    status,
    waitingOn: input.waitingOn ?? current.waitingOn,
    note: input.note,
    evidence: input.evidence,
    revision: current.revision + 1,
    updatedAt: now,
  }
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
