import { describe, expect, test } from "bun:test"

import { TurnLog } from "./turn-log"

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
})
