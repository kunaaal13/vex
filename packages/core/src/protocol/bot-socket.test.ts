import { expect, test } from "bun:test"

import { parseServerMessage } from "./bot-socket"

const record = (seq: number, event: Record<string, string>) => ({
  seq,
  threadId: 1,
  turnId: 1,
  at: 1_700_000_000_000,
  event,
})

test("an events frame keeps the records it knows when one is of an unknown type", () => {
  const parsed = parseServerMessage({
    type: "events",
    threadId: 1,
    events: [
      record(1, { type: "user_msg", text: "Hi", clientId: "c1" }),
      record(2, { type: "from_a_newer_server" }),
      record(3, { type: "text", delta: "Hello" }),
    ],
  })

  expect(parsed?.dropped).toBe(1)
  expect(parsed?.message.type).toBe("events")

  if (parsed?.message.type !== "events") throw new Error("expected an events frame")

  expect(parsed.message.events.map((item) => item.seq)).toEqual([1, 3])
})

test("a frame that parses whole drops nothing, and an unknown frame type is null", () => {
  expect(parseServerMessage({ type: "pins", pins: [] })).toEqual({
    message: { type: "pins", pins: [] },
    dropped: 0,
  })
  expect(parseServerMessage({ type: "from_a_newer_server" })).toBeNull()
  expect(parseServerMessage({ type: "events", threadId: "x", events: [] })).toBeNull()
})
