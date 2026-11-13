import { describe, expect, test } from "bun:test"

import type { ChatMessage } from "@kriyabot/chat/messages"

import {
  condenseTurns,
  currentTurn,
  type OutlineTurn,
  outlineTurns,
  peekTime,
  placeOf,
  snippet,
} from "./outline"

function message(
  role: ChatMessage["role"],
  firstSeq: number,
  turnId: number,
  text: string,
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  return {
    threadId: 1,
    turnId,
    role,
    text,
    status: "done",
    firstSeq,
    lastSeq: firstSeq,
    ...extra,
  }
}

function turn(seq: number): OutlineTurn {
  return { seq, ask: `ask ${seq}`, reply: "", at: null }
}

describe("snippet", () => {
  test("drops markdown markers and collapses whitespace", () => {
    expect(snippet("# Plan\n\n- **ship** the `outline`\n> see [docs](https://x.dev)")).toBe(
      "Plan ship the outline see docs",
    )
  })

  test("caps long text with an ellipsis", () => {
    expect(snippet("a".repeat(20), 10)).toBe(`${"a".repeat(9)}…`)
  })
})

describe("outlineTurns", () => {
  test("pairs each user message with the first reply after it and its turn's start", () => {
    const turns = outlineTurns(
      [
        message("user", 1, 1, "Find flights"),
        message("assistant", 2, 1, "Looking now."),
        message("assistant", 5, 1, "Found three."),
        message("user", 8, 2, "Cheapest?"),
      ],
      [
        { turnId: 1, startedAt: 1000, endedAt: 2000, lastSeq: 6, failed: false },
        { turnId: 2, startedAt: 3000, endedAt: null, lastSeq: 8, failed: false },
      ],
    )

    expect(turns).toEqual([
      { seq: 1, ask: "Find flights", reply: "Looking now.", at: 1000 },
      { seq: 8, ask: "Cheapest?", reply: "", at: 3000 },
    ])
  })

  test("gives a steered message the reply written after it", () => {
    const turns = outlineTurns(
      [
        message("user", 1, 1, "Draft it"),
        message("assistant", 2, 1, "Drafting"),
        message("user", 3, 1, "Shorter please"),
        message("assistant", 4, 1, "Short draft"),
      ],
      [],
    )

    expect(turns.map((one) => [one.ask, one.reply, one.at])).toEqual([
      ["Draft it", "Drafting", null],
      ["Shorter please", "Short draft", null],
    ])
  })

  test("names files when a message has no text, and quiet or failed replies plainly", () => {
    const file = { id: "a", name: "a.png", mime: "image/png", size: 1 }
    const turns = outlineTurns(
      [
        message("user", 1, 1, "", { attachments: [file, file] }),
        message("assistant", 2, 1, "QUIET"),
        message("user", 3, 2, "Again"),
        message("assistant", 4, 2, "", { status: "error" }),
      ],
      [],
    )

    expect(turns.map((one) => one.ask)).toEqual(["2 files", "Again"])
    expect(turns[1]?.reply).toBe("The reply failed.")
  })
})

describe("condenseTurns", () => {
  test("keeps one bar per turn when they fit", () => {
    const bars = condenseTurns([turn(1), turn(2), turn(3)], 24)

    expect(bars.map((bar) => bar.seqs)).toEqual([[1], [2], [3]])
  })

  test("spreads many turns over at most `max` bars, first and last included", () => {
    const turns = Array.from({ length: 50 }, (_, index) => turn(index + 1))
    const bars = condenseTurns(turns, 24)

    expect(bars).toHaveLength(24)
    expect(bars[0]?.turn.seq).toBe(1)
    expect(bars.at(-1)?.seqs.at(-1)).toBe(50)
    expect(bars.flatMap((bar) => bar.seqs)).toEqual(turns.map((one) => one.seq))
  })
})

describe("placeOf", () => {
  test("reads in view, above and below", () => {
    expect(placeOf(true, -50, 0)).toBe("in")
    expect(placeOf(false, -50, 0)).toBe("above")
    expect(placeOf(false, 900, 0)).toBe("below")
  })
})

describe("currentTurn", () => {
  test("is the last message past the reading line, only one", () => {
    const places = new Map([
      [1, "above"],
      [2, "in"],
      [3, "below"],
    ] as const)

    expect(currentTurn([1, 2, 3], places)).toBe(2)
  })

  test("stays on a message above the line while its long reply is read", () => {
    const places = new Map([
      [1, "above"],
      [2, "below"],
    ] as const)

    expect(currentTurn([1, 2], places)).toBe(1)
  })

  test("is the first message before any reaches the line", () => {
    const places = new Map([
      [1, "below"],
      [2, "below"],
    ] as const)

    expect(currentTurn([1, 2], places)).toBe(1)
  })
})

describe("peekTime", () => {
  test("shows the clock time on the same day and the date otherwise", () => {
    const now = new Date(2026, 10, 14, 18, 0).getTime()

    expect(peekTime(new Date(2026, 10, 14, 13, 28).getTime(), now, "en-US")).toBe("1:28 PM")
    expect(peekTime(new Date(2026, 10, 3, 9, 5).getTime(), now, "en-US")).toBe("Nov 3")
  })
})
