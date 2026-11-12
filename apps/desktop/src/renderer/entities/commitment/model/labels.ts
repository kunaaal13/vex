import type { Commitment } from "@kriyabot/protocol/commitments"

/** Who an open commitment waits on, as its row says it. */
export const WAITING_LABEL: Record<Commitment["waitingOn"], string> = {
  bot: "Bot is following up",
  user: "Needs you",
  external: "Waiting on someone else",
}

/** A commitment's state in a few words: who it waits on while open, else how it closed. */
export const STATUS_LABEL: Record<Exclude<Commitment["status"], "open">, string> = {
  resolved: "Resolved",
  cancelled: "Cancelled",
}

/** The row's state text for a commitment. */
export function commitmentState(item: Commitment): string {
  if (item.status === "open") return WAITING_LABEL[item.waitingOn]

  return STATUS_LABEL[item.status]
}

/** Whether an open commitment is waiting on the user. */
export const needsUser = (item: Commitment) => item.status === "open" && item.waitingOn === "user"
