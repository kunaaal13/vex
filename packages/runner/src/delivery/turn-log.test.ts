import { describe, expect, test } from "bun:test"

import { MAX_BUFFERED, MAX_BUFFERED_BYTES, TurnLog } from "./turn-log"

const event = { type: "turn.event", turnId: "t1", event: { type: "text", delta: "hi" } } as const

describe("TurnLog", () => {
  test("numbers messages and replays only what the hub missed", () => {
    const log = new TurnLog("t1")

    log.append(event)
    log.append(event)
    log.append(event)

    expect(log.lastSeq).toBe(3)
    expect(log.after(1).map((message) => message.seq)).toEqual([2, 3])
  })

  test("settles once the last message of an ended turn is acked", () => {
    const log = new TurnLog("t1")

    log.append(event)
    log.append({ type: "turn.failed", turnId: "t1", error: "boom" })

    expect(log.settled).toBe(false)

    log.ack(2)

    expect(log.settled).toBe(true)
  })

  test("keeps at most its byte budget, and replay past an evicted message shows the gap", () => {
    const log = new TurnLog("t1")
    const delta = "x".repeat(1024 * 1024)
    const big = { type: "turn.event", turnId: "t1", event: { type: "text", delta } } as const
    const count = Math.ceil(MAX_BUFFERED_BYTES / delta.length) + 4

    for (let index = 0; index < count; index++) log.append(big)

    const replay = log.after(0)
    const kept = replay.reduce((sum, message) => sum + JSON.stringify(message).length, 0)

    expect(kept).toBeLessThanOrEqual(MAX_BUFFERED_BYTES)
    // The oldest went: the hub sees replay start past what it has, and fails the turn.
    expect(replay[0]?.seq).toBeGreaterThan(1)
    expect(replay.at(-1)?.seq).toBe(count)
  })

  test("keeps at most its message count, oldest evicted first", () => {
    const log = new TurnLog("t1")

    for (let index = 0; index < MAX_BUFFERED + 3; index++) log.append(event)

    const replay = log.after(0)

    expect(replay).toHaveLength(MAX_BUFFERED)
    expect(replay[0]?.seq).toBe(4)
    expect(log.after(MAX_BUFFERED)).toHaveLength(3)
  })

  test("always keeps the newest message, even one past the whole budget", () => {
    const log = new TurnLog("t1")
    const delta = "x".repeat(MAX_BUFFERED_BYTES + 1)

    log.append(event)
    log.append({ type: "turn.event", turnId: "t1", event: { type: "text", delta } })

    expect(log.after(0).map((message) => message.seq)).toEqual([2])
  })
})
