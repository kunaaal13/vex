import { expect, test } from "bun:test"

import type { ApprovalCard } from "@vex/core/chat/cards"
import type { EngineSwitchView } from "@vex/core/chat/engine-fallback"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { ToolCallView } from "@vex/core/chat/tool-calls"

import { groupToolRuns, messageRow, turnReplyTexts } from "./chat-timeline"

const reply: ChatMessage = {
  threadId: 1,
  turnId: 2,
  firstSeq: 3,
  lastSeq: 4,
  role: "assistant",
  status: "done",
  text: " First ",
}

test("footer copy joins finished reply segments only after streaming closes", () => {
  const streaming: ChatMessage = {
    ...reply,
    firstSeq: 6,
    lastSeq: 7,
    text: "Second",
    status: "streaming",
  }
  const history: ChatMessage[] = [
    { ...reply, turnId: 1, text: "Earlier" },
    reply,
    { ...reply, role: "user", text: "More" },
    { ...reply, text: "NOTHING." },
    { ...reply, text: "Warning: Under-development features enabled: see config.toml." },
    { ...reply, text: "Failed", status: "error" },
  ]

  expect([...turnReplyTexts([...history, streaming])]).toEqual([
    [1, "Earlier"],
    [2, "First"],
  ])
  expect(turnReplyTexts([...history, { ...streaming, lastSeq: 8, status: "done" }]).get(2)).toBe(
    "First\n\nSecond",
  )
})

function chip(seq: number, status: ToolCallView["status"] = "ok") {
  const call: ToolCallView = {
    callId: `t${seq}`,
    firstSeq: seq,
    threadId: 1,
    turnId: 2,
    name: "read",
    status,
    input: "",
    output: null,
    files: [],
    view: null,
    blocks: null,
    replies: null,
    skill: null,
    reaction: null,
    roleChange: null,
    clipped: false,
    kind: null,
    diffs: [],
    startedAt: 0,
    endedAt: status === "running" ? null : 1,
    parentCallId: null,
    subagent: null,
  }

  return { seq, call }
}

test("pending approvals, engine switches and running tools separate settled runs in event order", () => {
  const approval: ApprovalCard = {
    id: "approval",
    openedSeq: 3,
    closedSeq: null,
    state: "open",
    threadId: 1,
    turnId: 2,
    action: "write",
    detail: "file",
  }
  const change: EngineSwitchView = { seq: 5, turnId: 2, note: "Switched engine" }
  const card = { seq: approval.openedSeq, node: approval }
  const divider = { seq: change.seq, node: change }
  const first = chip(1)
  const failed = chip(2, "failed")
  const single = chip(4)
  const next = chip(6)
  const running = chip(7, "running")
  const last = chip(8)
  const rows = groupToolRuns<ApprovalCard | EngineSwitchView>([
    first,
    failed,
    single,
    next,
    running,
    last,
    divider,
    card,
  ])

  expect(rows).toEqual([
    { seq: 1, calls: [first.call, failed.call] },
    card,
    single,
    divider,
    next,
    running,
    last,
  ])
  expect(rows[1]).toBe(card)
  expect(rows[3]).toBe(divider)
  expect(rows[5]).toBe(running)
})

test("a message's row is keyed by its first event, the seq a jump points at", () => {
  expect(messageRow(598)).toBe("n598")
  // Not the footer's or a tool chip's key: those sit beside the message, not in its place.
  expect(messageRow(598)).not.toBe("n598.4")
})
