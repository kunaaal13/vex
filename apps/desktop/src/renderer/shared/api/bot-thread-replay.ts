import type { EventRecord } from "@vex/core/protocol/event-log"

/** Transport replay state; view projection, pagination, and async retirement stay with the hook. */
export interface ThreadReplayState {
  readonly cursor: number
  readonly replaying: boolean
  readonly buffered: readonly EventRecord[]
  readonly gap: boolean
}

/** Inputs from the currently active connection/replay; the hook retires stale async responses. */
export type ThreadReplayAction =
  | { type: "begin" }
  | { type: "disconnect" }
  | { type: "receive"; records: readonly EventRecord[] }
  | { type: "succeed"; records: readonly EventRecord[]; cursor: number }
  | { type: "fail" }

/** Records to project once, and whether a gap requires the displayed replay window to reset. */
export interface ThreadReplayTransition {
  state: ThreadReplayState
  records: readonly EventRecord[]
  resetView: boolean
}

/** A new thread starts buffering until its first replay lands. */
export function initialThreadReplay(): ThreadReplayState {
  return { cursor: 0, replaying: true, buffered: [], gap: false }
}

function accept(
  state: ThreadReplayState,
  records: readonly EventRecord[],
  floorTurn: number,
  cursor = 0,
): ThreadReplayTransition {
  const fresh = records.filter((record) => record.seq > state.cursor && record.turnId >= floorTurn)

  // Replay/live batches arrive oldest first; buffered broadcasts are sorted before draining.
  return {
    state: { ...state, cursor: Math.max(state.cursor, cursor, fresh.at(-1)?.seq ?? 0) },
    records: fresh,
    resetView: false,
  }
}

/** Advances replay bookkeeping without I/O or React state; covered raw cursors survive compaction. */
export function transitionThreadReplay(
  state: ThreadReplayState,
  action: ThreadReplayAction,
  floorTurn: number,
): ThreadReplayTransition {
  switch (action.type) {
    case "begin":
      return {
        state: { cursor: state.gap ? 0 : state.cursor, replaying: true, buffered: [], gap: false },
        records: [],
        resetView: state.gap,
      }
    case "disconnect":
      return { state: { ...state, replaying: true }, records: [], resetView: false }
    case "receive":
      if (!state.replaying) return accept(state, action.records, floorTurn)

      return {
        state: { ...state, buffered: [...state.buffered, ...action.records] },
        records: [],
        resetView: false,
      }
    case "succeed": {
      const replay = accept(state, action.records, floorTurn, action.cursor)
      const live = accept(
        replay.state,
        state.buffered.toSorted((a, b) => a.seq - b.seq),
        floorTurn,
      )

      return {
        state: { ...live.state, buffered: [], replaying: false },
        records: [...replay.records, ...live.records],
        resetView: false,
      }
    }

    case "fail": {
      const live = accept(
        state,
        state.buffered.toSorted((a, b) => a.seq - b.seq),
        floorTurn,
      )

      return {
        state: { ...live.state, buffered: [], replaying: false, gap: true },
        records: live.records,
        resetView: false,
      }
    }
  }

  throw new Error("Unknown thread replay transition")
}
