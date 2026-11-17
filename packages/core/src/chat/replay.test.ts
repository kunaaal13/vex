import { expect, test } from "bun:test"

import type { ChangedFile } from "@vex/core/protocol/engine-event"
import type { EventRecord, LogEvent } from "@vex/core/protocol/event-log"

import { type ChangesView, reduceChanges } from "./changes"
import { type ChatMessage, reduce as reduceMessages } from "./messages"
import { type PlanView, reducePlans } from "./plans"
import { compactRecords, forBrowser, TOOL_PREVIEW_CHARS } from "./replay"

/** The records of one turn, numbered from 1. */
function turn(events: LogEvent[]): EventRecord[] {
  return events.map((event, index) => ({
    seq: index + 1,
    threadId: 1,
    turnId: 1,
    at: index,
    event,
  }))
}

const FILE: ChangedFile = { path: "src/a.ts", status: "modified", added: 2, removed: 1 }

/**
 * The part of the browser fold (`bot-thread.ts`) that compaction must leave unchanged: bubbles,
 * the thinking indicator, the context gauge, plans and change sets. Reasoning and context are
 * folded here the same way `nextReasoning` and `nextContext` fold them in the renderer.
 */
function chat(records: readonly EventRecord[]) {
  let messages: readonly ChatMessage[] = []
  let reasoning = ""
  let context: { used: number; size: number | null } | null = null
  let plans: readonly PlanView[] = []
  let changes: readonly ChangesView[] = []

  for (const record of records) {
    const { event } = record

    messages = reduceMessages(messages, record)

    if (event.type === "reasoning") reasoning = (reasoning + event.delta).slice(-2000)
    else if (event.type === "text" || event.type === "user_msg") reasoning = ""

    if (event.type === "context") context = { used: event.used, size: event.size }
    else if (event.type === "usage" && event.contextTokens !== undefined)
      context = { used: event.contextTokens, size: null }

    plans = reducePlans(plans, record)
    changes = reduceChanges(changes, record)
  }

  return { messages, reasoning, context, plans, changes }
}

test("folding the compacted records gives the same chat as folding every event", () => {
  const full = turn([
    { type: "user_msg", text: "Refactor the parser", clientId: "c1" },
    { type: "reasoning", delta: "Look at " },
    { type: "reasoning", delta: "the old parser" },
    { type: "text", delta: "I'll start " },
    { type: "text", delta: "by reading the file" },
    { type: "plan", entries: [{ content: "read", status: "in_progress" }] },
    { type: "plan", entries: [{ content: "read", status: "completed" }] },
    {
      type: "changes",
      files: [FILE],
      patch: "@@ -1 +1 @@",
      chatFiles: [FILE],
      chatPatch: "@@ -2 +2 @@",
      turnRef: "refs/vex/turns/chat/1",
    },
    { type: "usage", inputTokens: 10, outputTokens: 5 },
    { type: "context", used: 4000, size: 8000 },
    { type: "usage", inputTokens: 20, outputTokens: 10, contextTokens: 4500 },
    { type: "done" },
  ])

  expect(chat(compactRecords(full))).toEqual(chat(full))
})

test("a trailing context-less usage is dropped, leaving the real context gauge", () => {
  const full = turn([
    { type: "user_msg", text: "Hi", clientId: "c1" },
    { type: "context", used: 2000, size: 8000 },
    { type: "usage", inputTokens: 5, outputTokens: 5 },
    { type: "done" },
  ])

  const compact = compactRecords(full)

  expect(compact.some((record) => record.event.type === "usage")).toBe(false)
  expect(chat(compact)).toEqual(chat(full))
  expect(chat(compact).context).toEqual({ used: 2000, size: 8000 })
})

test("forBrowser rewrites a change set's turnRef and strips its patches", () => {
  const event: Extract<LogEvent, { type: "changes" }> = {
    type: "changes",
    files: [FILE],
    patch: "@@ -1 +1 @@",
    chatFiles: [FILE],
    chatPatch: "@@ -2 +2 @@",
    turnRef: "refs/vex/turns/chat/1",
  }
  const record: EventRecord = { seq: 8, threadId: 1, turnId: 1, at: 7, event }

  const out = forBrowser(record)

  expect(out.clipped).toBe(true)
  expect(out.event.type).toBe("changes")

  if (out.event.type === "changes") {
    expect(out.event.turnRef).toBe("refs/kriya/turns/chat/1")
    expect(out.event.patch).toBe("")
    expect(out.event.chatPatch).toBe("")
  }

  expect(event.turnRef).toBe("refs/vex/turns/chat/1")
})

test("forBrowser previews a long tool input and leaves a short record untouched", () => {
  const long: EventRecord = {
    seq: 1,
    threadId: 1,
    turnId: 1,
    at: 0,
    event: {
      type: "tool_start",
      callId: "c1",
      name: "read",
      input: "x".repeat(TOOL_PREVIEW_CHARS + 50),
    },
  }
  const clipped = forBrowser(long)

  expect(clipped.clipped).toBe(true)
  expect(clipped.event.type).toBe("tool_start")

  if (clipped.event.type === "tool_start") {
    expect(clipped.event.input).toBe(`${"x".repeat(TOOL_PREVIEW_CHARS)}…`)
  }

  const short: EventRecord = {
    seq: 2,
    threadId: 1,
    turnId: 1,
    at: 1,
    event: { type: "text", delta: "hi" },
  }

  expect(forBrowser(short)).toBe(short)
})
