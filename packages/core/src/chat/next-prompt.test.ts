import { describe, expect, test } from "bun:test"

import type { ChatMessage } from "./messages"
import {
  cleanNextPrompt,
  NEXT_PROMPT_CHARS,
  nextPromptPlan,
  nextPromptPrompt,
  nextPromptSource,
  nextPromptText,
} from "./next-prompt"
import type { ToolCallView } from "./tool-calls"
import type { TurnTime } from "./turn-times"

const turn = (turnId: number, extra: Partial<TurnTime> = {}): TurnTime => ({
  turnId,
  startedAt: 0,
  endedAt: 10,
  lastSeq: 1,
  failed: false,
  ...extra,
})

const replies = (turnId: number, list: string[]): ToolCallView => ({
  callId: `${turnId}-replies`,
  threadId: 1,
  turnId,
  name: "suggest_replies",
  status: "ok",
  firstSeq: 0,
  input: "",
  output: null,
  files: [],
  view: null,
  blocks: null,
  replies: list,
  skill: null,
  reaction: null,
  roleChange: null,
  clipped: false,
  kind: null,
  diffs: [],
  startedAt: 0,
  endedAt: null,
  parentCallId: null,
  subagent: null,
})

const message = (role: ChatMessage["role"], text: string, seq: number): ChatMessage => ({
  threadId: 1,
  turnId: 1,
  role,
  text,
  status: "done",
  firstSeq: seq,
  lastSeq: seq,
})

describe("nextPromptPlan", () => {
  const calm = { calls: [], waiting: false, busy: false }

  test("follows the newest turn that finished cleanly", () => {
    expect(nextPromptPlan({ ...calm, times: [turn(1), turn(2)] })).toEqual({
      turnId: 2,
      reply: null,
    })
  })

  test("takes the bot's first quick reply", () => {
    const plan = nextPromptPlan({
      ...calm,
      times: [turn(3)],
      calls: [replies(3, ["Book it", "Show cheaper ones"])],
    })

    expect(plan).toEqual({ turnId: 3, reply: "Book it" })
  })

  test("ignores quick replies of an older turn", () => {
    const plan = nextPromptPlan({
      ...calm,
      times: [turn(3), turn(4)],
      calls: [replies(3, ["Yes"])],
    })

    expect(plan).toEqual({ turnId: 4, reply: null })
  })

  test("suggests nothing while a reply runs, a card waits, or after a failure", () => {
    expect(nextPromptPlan({ ...calm, times: [turn(1)], busy: true })).toBeNull()
    expect(nextPromptPlan({ ...calm, times: [turn(1)], waiting: true })).toBeNull()
    expect(nextPromptPlan({ ...calm, times: [turn(1, { endedAt: null })] })).toBeNull()
    expect(nextPromptPlan({ ...calm, times: [turn(1, { failed: true })] })).toBeNull()
    expect(nextPromptPlan({ ...calm, times: [] })).toBeNull()
  })
})

describe("nextPromptText", () => {
  test("prefers the reply, else the generated text for the same turn", () => {
    expect(nextPromptText({ turnId: 2, reply: "Yes" }, { turnId: 2, text: "Other" })).toBe("Yes")
    expect(nextPromptText({ turnId: 2, reply: null }, { turnId: 2, text: "Other" })).toBe("Other")
    expect(nextPromptText({ turnId: 2, reply: null }, { turnId: 1, text: "Stale" })).toBeNull()
    expect(nextPromptText({ turnId: 2, reply: null }, null)).toBeNull()
    expect(nextPromptText(null, { turnId: 2, text: "Other" })).toBeNull()
  })
})

describe("nextPromptSource", () => {
  test("CLI and Workers AI bots use Workers AI; key bots their own model, none without a key", () => {
    expect(nextPromptSource({ protocol: "acp", keyProvider: "claude-auth", hasKey: false })).toBe(
      "workers-ai",
    )
    expect(nextPromptSource({ protocol: "ai-sdk", keyProvider: null, hasKey: false })).toBe(
      "workers-ai",
    )
    expect(nextPromptSource({ protocol: "ai-sdk", keyProvider: "openai", hasKey: true })).toBe(
      "bot",
    )
    expect(nextPromptSource({ protocol: "ai-sdk", keyProvider: "openai", hasKey: false })).toBe(
      null,
    )
  })
})

describe("nextPromptPrompt", () => {
  test("reads the newest finished messages, only when the chat ends on a reply", () => {
    const prompt = nextPromptPrompt([
      message("user", "Find flights", 1),
      message("assistant", "Here are three.", 2),
    ])

    expect(prompt).toContain("User: Find flights")
    expect(prompt).toContain("Assistant: Here are three.")
    expect(nextPromptPrompt([message("user", "Hi", 1)])).toBeNull()
  })
})

describe("cleanNextPrompt", () => {
  test("keeps one clean line", () => {
    expect(cleanNextPrompt('"Book the 9am one"\nBecause…')).toBe("Book the 9am one")
    expect(cleanNextPrompt("User: Show me the cheaper ones")).toBe("Show me the cheaper ones")
  })

  test("reads NONE and blanks as no suggestion", () => {
    expect(cleanNextPrompt("NONE")).toBeNull()
    expect(cleanNextPrompt("none.")).toBeNull()
    expect(cleanNextPrompt("   ")).toBeNull()
  })

  test("cuts a long line", () => {
    expect(cleanNextPrompt("a".repeat(300))?.length).toBe(NEXT_PROMPT_CHARS)
  })
})
