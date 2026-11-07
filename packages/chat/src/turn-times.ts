import type { EventRecord } from "@kriyabot/protocol/event-log"

/** How long one turn worked: from the user's message to its end, or still running. */
export interface TurnTime {
  turnId: number
  startedAt: number
  endedAt: number | null
  /** The turn's latest event, so its timer sits after everything it did. */
  lastSeq: number
  /** Ended by Stop or a failure, not a finished reply. */
  failed: boolean
}

/** Folds the log into per-turn timings. Pure. */
export function reduceTurnTimes(times: readonly TurnTime[], record: EventRecord): TurnTime[] {
  const { event, turnId, at, seq } = record
  const current = times.find((time) => time.turnId === turnId)

  if (!current) {
    return [...times, { turnId, startedAt: at, endedAt: null, lastSeq: seq, failed: false }]
  }

  const ends = event.type === "done" || event.type === "error"

  return times.map((time) =>
    time.turnId === turnId
      ? {
          ...time,
          lastSeq: seq,
          endedAt: ends ? at : time.endedAt,
          failed: ends ? event.type === "error" : time.failed,
        }
      : time,
  )
}

/** "42s", "1m 4s", "1h 2m". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))

  if (seconds < 60) return `${seconds}s`

  const minutes = Math.floor(seconds / 60)

  if (minutes < 60) return `${minutes}m ${seconds % 60}s`

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
