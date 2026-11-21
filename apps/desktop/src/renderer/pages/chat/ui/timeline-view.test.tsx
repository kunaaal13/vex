import { expect, test } from "bun:test"

import { lookOf } from "@vex/core/bots/avatars"
import type { Bot } from "@vex/core/bots/schema"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { ToolCallView } from "@vex/core/chat/tool-calls"
import { isValidElement, Suspense } from "react"

import { type SettledRowsInput, settledRows } from "./timeline-view"

const BOT: Bot = {
  id: 1,
  name: "Muse",
  role: "",
  avatar: lookOf("blue-rectangle"),
  engineId: "workers-ai",
  model: "m",
  createdAt: 1,
  mcpServerIds: [],
  toolsOff: [],
  skillIds: [],
  runnerId: null,
  runsOnly: false,
  starterPrompts: [],
  kind: "bot",
  backgroundModel: null,
  backgroundMcp: true,
  pinned: false,
  hidden: false,
  muted: false,
  paused: false,
  section: null,
  fallbacks: [],
}

function message(role: ChatMessage["role"], seq: number, text: string): ChatMessage {
  return { threadId: 1, turnId: 1, role, text, status: "done", firstSeq: seq, lastSeq: seq }
}

/** A finished `render_html` call at `seq` that drew a page. */
function viewCall(seq: number): ToolCallView {
  return {
    callId: `call${seq}`,
    threadId: 1,
    turnId: 1,
    name: "render_html",
    status: "ok",
    firstSeq: seq,
    input: "{}",
    output: "{}",
    files: [],
    view: { title: "Chart", html: "<p>Hi</p>" },
    blocks: null,
    replies: null,
    skill: null,
    reaction: null,
    roleChange: null,
    clipped: false,
    kind: null,
    diffs: [],
    startedAt: 1,
    endedAt: 2,
    parentCallId: null,
    subagent: null,
  }
}

const noop = () => undefined

function input(fields: Partial<SettledRowsInput>): SettledRowsInput {
  return {
    bot: BOT,
    threadId: 1,
    busy: false,
    settled: [],
    toolCalls: [],
    finishedTimes: [],
    plans: [],
    cards: [],
    notes: [],
    switches: [],
    changes: [],
    pinned: new Set(),
    toolDetail: async () => ({ input: "", output: null }),
    answer: async () => undefined,
    stop: async () => undefined,
    onSend: noop,
    onSaveSkill: noop,
    onRetry: noop,
    onOpenChanges: noop,
    onTogglePin: noop,
    openBrowser: undefined,
    provideSecret: undefined,
    ...fields,
  }
}

test("rows run in event order, each keyed by what it shows", () => {
  const rows = settledRows(
    input({
      settled: [message("user", 1, "Draw it"), message("assistant", 4, "Here it is")],
      toolCalls: [viewCall(2)],
    }),
  )

  expect(rows.map((row) => row.key)).toEqual(["m1", "tcall2", "gcall2", "m4", "screen"])
  expect(rows.map((row) => row.seq)).toEqual([1, 2, 2.2, 4, Infinity])
})

test("a page a bot published is keyed on its outermost element", () => {
  const rows = settledRows(input({ toolCalls: [viewCall(2)] }))
  const page = rows.find((row) => row.key === "gcall2")

  // The lazy view's Suspense is the element the list keys; a key inside it would be lost.
  expect(isValidElement(page?.content)).toBe(true)
  expect(isValidElement(page?.content) && page.content.type).toBe(Suspense)
  expect(isValidElement(page?.content) && page.content.key).toBe("gcall2")
})
