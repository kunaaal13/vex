import { describe, expect, test } from "bun:test"

import type { EventRecord } from "@vex/core/protocol/event-log"

import {
  CLI_HANDOFF_BUDGET,
  clockLine,
  isCliCommand,
  transcriptForCli,
  withClock,
  workSteps,
} from "./context"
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

describe("clockLine", () => {
  const now = new Date("2026-11-14T06:30:00Z")

  test("gives the user's local time, zone and offset", () => {
    const line = clockLine(now, "Asia/Kolkata")

    expect(line).toContain("Saturday, 14 November 2026")
    expect(line).toContain("12:00")
    expect(line).toContain("Asia/Kolkata (UTC+05:30)")
  })

  test("falls back to UTC when the zone is unknown or missing", () => {
    expect(clockLine(now, null)).toContain("06:30 in the user's time zone, UTC (UTC+00:00)")
    expect(clockLine(now, "Mars/Olympus")).toContain("UTC (UTC+00:00)")
  })

  test("follows a CLI message", () => {
    expect(withClock("hi", "It is now…")).toBe("hi\n\n[It is now…]")
  })
})

describe("isCliCommand", () => {
  const names = ["review", "compact", "plugin:run"]

  test("a known command alone or with arguments", () => {
    expect(isCliCommand("/review", names)).toBe(true)
    expect(isCliCommand("/compact keep the plan", names)).toBe(true)
    expect(isCliCommand("  /plugin:run\nnext line", names)).toBe(true)
  })

  test("paths, unknown names and mid-text commands are plain text", () => {
    expect(isCliCommand("/Users/me/notes.md fix this", names)).toBe(false)
    expect(isCliCommand("/reviews", names)).toBe(false)
    expect(isCliCommand("please /review", names)).toBe(false)
    expect(isCliCommand("/", names)).toBe(false)
  })
})
