import { describe, expect, test } from "bun:test"

import type { EventRecord } from "@kriyabot/protocol/event-log"

import { CLI_HANDOFF_BUDGET, transcriptForCli, workSteps } from "./context"
import type { ChatMessage } from "./messages"

const message = (seq: number, role: ChatMessage["role"], text: string): ChatMessage => ({
  threadId: 1,
  turnId: seq,
  role,
  text,
  status: "done",
  firstSeq: seq,
  lastSeq: seq,
})

/** A chat of `count` messages, alternating user and bot, each `size` characters long. */
const chat = (count: number, size: number) =>
  Array.from({ length: count }, (_, index) =>
    message(index + 1, index % 2 === 0 ? "user" : "assistant", `${index}:`.padEnd(size, "x")),
  )

describe("CLI handoff transcript", () => {
  test("a short chat comes back whole, without markers", () => {
    const text = transcriptForCli([...chat(4, 20), message(5, "user", "now")])

    expect(text.split("\n\n")).toHaveLength(4)
    expect(text).not.toContain("history_read")
    expect(text).not.toContain("now")
  })

  test("a long chat keeps its opening, the latest messages, shortened older ones and work", () => {
    const steps = workSteps([
      {
        seq: 1,
        threadId: 1,
        turnId: 1,
        at: 0,
        event: {
          type: "tool_start",
          callId: "a",
          name: "web_fetch",
          input: { url: "https://x.y" },
        },
      } satisfies EventRecord,
    ])

    const text = transcriptForCli(chat(200, 1_000), steps)

    expect(text.startsWith("User: 0:")).toBe(true)
    expect(text).toContain("[Older messages, shortened:]")
    expect(text).toContain("[Latest messages:]")
    expect(text).toContain("199:")
    expect(text).toContain("- web_fetch https://x.y")
    expect(text).toContain("history_read")
    expect(text.length).toBeLessThan(
      Object.values(CLI_HANDOFF_BUDGET).reduce((sum, part) => sum + part, 0) + 1_000,
    )
  })
})
