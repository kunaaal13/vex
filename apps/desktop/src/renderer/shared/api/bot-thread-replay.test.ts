import { expect, test } from "bun:test"

import type { EventRecord } from "@vex/core/protocol/event-log"

import { initialThreadReplay, transitionThreadReplay } from "./bot-thread-replay"

function record(seq: number, turnId = 1): EventRecord {
  return { seq, threadId: 1, turnId, at: seq, event: { type: "text", delta: String(seq) } }
}

test("a compacted replay drains only buffered events beyond its covered cursor", () => {
  const initial = initialThreadReplay()
  const buffered = transitionThreadReplay(
    initial,
    { type: "receive", records: [record(12), record(9), record(11)] },
    1,
  )
  const replayed = transitionThreadReplay(
    buffered.state,
    { type: "succeed", records: [record(2)], cursor: 10 },
    1,
  )

  expect(buffered.records).toEqual([])
  expect(replayed.records.map((item) => item.seq)).toEqual([2, 11, 12])
  expect(replayed.state.cursor).toBe(12)
  expect(replayed.state.replaying).toBe(false)
  expect(initial.cursor).toBe(0)
  expect(initial.buffered).toEqual([])
})

test("a failed replay releases buffered live events and resets only when replay starts again", () => {
  const buffered = transitionThreadReplay(
    initialThreadReplay(),
    { type: "receive", records: [record(5)] },
    1,
  )
  const failed = transitionThreadReplay(buffered.state, { type: "fail" }, 1)

  expect(failed.records.map((item) => item.seq)).toEqual([5])
  expect(failed.state.gap).toBe(true)
  expect(failed.state.replaying).toBe(false)
  expect(failed.resetView).toBe(false)
  const live = transitionThreadReplay(failed.state, { type: "receive", records: [record(6)] }, 1)
  const retry = transitionThreadReplay(live.state, { type: "begin" }, 1)

  expect(live.records.map((item) => item.seq)).toEqual([6])
  expect(retry.resetView).toBe(true)
  expect(retry.state).toEqual({ cursor: 0, replaying: true, buffered: [], gap: false })
  expect(live.state.cursor).toBe(6)
})

test("disconnect buffers events, and the next replay begins at the last applied cursor", () => {
  const applied = transitionThreadReplay(
    initialThreadReplay(),
    { type: "succeed", records: [record(2)], cursor: 10 },
    1,
  )
  const disconnected = transitionThreadReplay(applied.state, { type: "disconnect" }, 1)
  const buffered = transitionThreadReplay(
    disconnected.state,
    { type: "receive", records: [record(11)] },
    1,
  )
  const restarted = transitionThreadReplay(buffered.state, { type: "begin" }, 1)

  expect(buffered.records).toEqual([])
  expect(restarted.state.cursor).toBe(10)
  expect(restarted.state.buffered).toEqual([])
  expect(restarted.resetView).toBe(false)
})

test("events below the displayed window are skipped but replay's raw cursor still advances", () => {
  const replayed = transitionThreadReplay(
    initialThreadReplay(),
    {
      type: "succeed",
      records: [record(1, 1), record(2, 2)],
      cursor: 10,
    },
    2,
  )

  expect(replayed.records.map((item) => item.seq)).toEqual([2])
  expect(replayed.state.cursor).toBe(10)
  const skipped = transitionThreadReplay(
    replayed.state,
    { type: "receive", records: [record(11, 1)] },
    2,
  )

  expect(skipped.records).toEqual([])
  expect(skipped.state.cursor).toBe(10)
  const live = transitionThreadReplay(
    skipped.state,
    { type: "receive", records: [record(12, 2)] },
    2,
  )

  expect(live.records.map((item) => item.seq)).toEqual([12])
  expect(live.state.cursor).toBe(12)
})
