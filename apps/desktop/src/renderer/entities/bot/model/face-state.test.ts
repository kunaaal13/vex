import { expect, test } from "bun:test"

import type { InboxItem } from "@kriyabot/protocol/inbox"

import { faceState, rosterFace, type TurnSnapshot } from "./face-state"

const quiet: TurnSnapshot = {
  busy: false,
  waiting: false,
  runningTool: null,
  streaming: false,
  failed: false,
  justFinished: false,
  paused: false,
}

test("a quiet bot idles, or sleeps while paused", () => {
  expect(faceState(quiet)).toBe("idle")
  expect(faceState({ ...quiet, paused: true })).toBe("sleeping")
})

test("a running turn thinks, writes, and uses tools", () => {
  const busy = { ...quiet, busy: true }

  expect(faceState(busy)).toBe("thinking")
  expect(faceState({ ...busy, streaming: true })).toBe("speaking")
  expect(faceState({ ...busy, runningTool: "web_search" })).toBe("searching")
  expect(faceState({ ...busy, runningTool: "Grep" })).toBe("searching")
  expect(faceState({ ...busy, runningTool: "Bash" })).toBe("working")
})

test("waiting on the user wins over everything else", () => {
  expect(faceState({ ...quiet, busy: true, waiting: true, runningTool: "Bash" })).toBe("listening")
})

test("a finished turn cheers, a failed one shows the error", () => {
  expect(faceState({ ...quiet, justFinished: true })).toBe("happy")
  expect(faceState({ ...quiet, failed: true, justFinished: true })).toBe("error")
})

test("a tool left running by an old turn does not move an idle face", () => {
  expect(faceState({ ...quiet, runningTool: "ask_user" })).toBe("idle")
  expect(faceState({ ...quiet, runningTool: "ask_user", justFinished: true })).toBe("happy")
})

const inboxItem = (kind: InboxItem["kind"], extra: Partial<InboxItem> = {}): InboxItem => ({
  kind,
  botId: 1,
  threadId: 1,
  threadTitle: "Chat",
  text: "",
  at: 0,
  ...extra,
})

test("the sidebar face follows the bot's inbox items", () => {
  expect(rosterFace([], 1, false)).toBe("idle")
  expect(rosterFace([], 1, true)).toBe("sleeping")
  expect(rosterFace([inboxItem("card")], 1, false)).toBe("listening")
  expect(rosterFace([inboxItem("unread")], 1, false)).toBe("happy")
  expect(rosterFace([inboxItem("failed")], 1, false)).toBe("error")
  expect(rosterFace([inboxItem("unread", { botId: 2 })], 1, false)).toBe("idle")
})

const working = (activity: InboxItem["activity"]) => [inboxItem("working", { activity })]

test("a working item shows what its turn is doing", () => {
  expect(rosterFace(working(undefined), 1, false)).toBe("thinking")
  expect(rosterFace(working({ phase: "thinking", tool: null }), 1, false)).toBe("thinking")
  expect(rosterFace(working({ phase: "writing", tool: null }), 1, false)).toBe("speaking")
  expect(rosterFace(working({ phase: "tool", tool: "web_search" }), 1, false)).toBe("searching")
  expect(rosterFace(working({ phase: "tool", tool: "Bash" }), 1, false)).toBe("working")
})
