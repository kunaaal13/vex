import { describe, expect, test } from "bun:test"

import {
  compactionPrompt,
  KEEP_RECENT_MESSAGES,
  MAX_COMPACTION_FAILURES,
  messagesToCompact,
  shouldCompact,
} from "./compaction"
import { buildContext, transcriptForCli } from "./context"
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

const chat = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    message(index + 1, index % 2 === 0 ? "user" : "assistant", `m${index + 1}`),
  )

const base = { window: 100_000, incomingChars: 0, compactedAt: null, failures: 0 }

describe("when to compact", () => {
  test("at 80% of the window, counting the new message as characters / 4", () => {
    expect(shouldCompact({ ...base, contextTokens: 79_000 })).toBe(false)
    expect(shouldCompact({ ...base, contextTokens: 79_000, incomingChars: 8_000 })).toBe(true)
    expect(shouldCompact({ ...base, contextTokens: 81_000 })).toBe(true)
  })

  test("not without a window or a size, after repeated failures, or before enough growth", () => {
    expect(shouldCompact({ ...base, contextTokens: 90_000, window: null })).toBe(false)
    expect(shouldCompact({ ...base, contextTokens: null })).toBe(false)
    expect(
      shouldCompact({ ...base, contextTokens: 90_000, failures: MAX_COMPACTION_FAILURES }),
    ).toBe(false)
    expect(shouldCompact({ ...base, contextTokens: 90_000, compactedAt: 88_000 })).toBe(false)
    expect(shouldCompact({ ...base, contextTokens: 90_000, compactedAt: 80_000 })).toBe(true)
  })
})

describe("what a compaction folds", () => {
  test("everything but the latest messages, once", () => {
    const history = chat(10)
    const fold = messagesToCompact(history, 0)

    expect(fold?.messages.map((entry) => entry.text)).toEqual(["m1", "m2", "m3", "m4"])
    expect(fold?.throughSeq).toBe(10 - KEEP_RECENT_MESSAGES)
    expect(messagesToCompact(history, fold?.throughSeq ?? 0)).toBeNull()
    expect(compactionPrompt("Earlier: Goa", fold?.messages ?? [])).toContain("Earlier: Goa")
  })

  test("the turn carries the summary and only the messages after it", () => {
    const history = [...chat(9), message(10, "user", "latest question")]
    const compacted = { summary: "They planned Goa.", throughSeq: 4 }
    const input = buildContext({ name: "Scout", role: "" }, history, new Date(0), { compacted })

    expect(input?.system).toContain("They planned Goa.")
    expect(input?.messages[0]?.content).toBe("m5")
    expect(transcriptForCli(history, [], compacted)).toMatch(/^\[Earlier in this chat/)
    expect(transcriptForCli(history, [], compacted)).not.toContain("m3")
  })
})
