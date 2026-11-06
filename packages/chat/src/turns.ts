import type { EventRecord } from "@kriyabot/protocol/event-log"

/**
 * One turn as the chat's trace shows it: when it ran, how it ended, and the reasoning the model
 * shared along the way. The projection of a turn's events. Browser-side only.
 */
export interface TurnView {
  turnId: number
  threadId: number
  startAt: number
  endAt: number | null
  status: "running" | "done" | "error"
  /** Everything the model reasoned this turn (capped from the start). */
  reasoning: string
  /** Where the trace sits: the turn's first event after the user's message. */
  firstSeq: number | null
}

/** How much reasoning a turn keeps for its trace. */
const REASONING_MAX = 8000

export function reduceTurns(turns: readonly TurnView[], record: EventRecord): TurnView[] {
  const { event, turnId, threadId, at, seq } = record

  if (event.type === "user_msg") {
    return [
      ...turns.filter((turn) => turn.turnId !== turnId),
      {
        turnId,
        threadId,
        startAt: at,
        endAt: null,
        status: "running",
        reasoning: "",
        firstSeq: null,
      },
    ]
  }

  return turns.map((turn) => {
    if (turn.turnId !== turnId) return turn

    const firstSeq = turn.firstSeq ?? seq

    if (event.type === "reasoning") {
      return {
        ...turn,
        firstSeq,
        reasoning: (turn.reasoning + event.delta).slice(0, REASONING_MAX),
      }
    }

    if (event.type === "done" || event.type === "error") {
      return { ...turn, firstSeq, endAt: at, status: event.type }
    }

    return { ...turn, firstSeq }
  })
}
