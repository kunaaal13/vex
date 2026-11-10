import type { EventRecord } from "@kriyabot/protocol/event-log"

/** One turn's plan as the chat shows it: where it first appeared, and its latest entries. */
export interface PlanView {
  turnId: number
  firstSeq: number
  entries: { content: string; status: "pending" | "in_progress" | "completed" }[]
}

/** Folds `plan` events: a turn's newest plan replaces its last, keeping its place. Pure. */
export function reducePlans(plans: readonly PlanView[], record: EventRecord): readonly PlanView[] {
  if (record.event.type !== "plan") return plans

  const { entries } = record.event

  const existing = plans.find((plan) => plan.turnId === record.turnId)

  if (existing) {
    return plans.map((plan) => (plan.turnId === record.turnId ? { ...plan, entries } : plan))
  }

  return [...plans, { turnId: record.turnId, firstSeq: record.seq, entries }]
}
