import { describe, expect, test } from "bun:test"

import type { EventRecord } from "@vex/core/chat/events"

import type { ApprovalCard } from "./cards"
import {
  editLabel,
  failureReason,
  nestSubagentCards,
  nestSubagentSteps,
  reactionsBySeq,
  reduceToolCalls,
  subagentReport,
  subagentRowItems,
  subagentStatus,
  subagentWaits,
  summarizeActivity,
  type ToolCallView,
} from "./tool-calls"

/** A finished call, with `extra` over the defaults. */
const call = (callId: string, extra: Partial<ToolCallView> = {}): ToolCallView => ({
  callId,
  threadId: 1,
  turnId: 1,
  name: callId,
  status: "ok",
  firstSeq: 0,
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
  endedAt: 72_000,
  parentCallId: null,
  subagent: null,
  ...extra,
})

/** A stored event on thread 1, turn 1, at `at`. */
const timedRecord = (seq: number, at: number, event: EventRecord["event"]): EventRecord => ({
  seq,
  threadId: 1,
  turnId: 1,
  at,
  event,
})

/** A stored event on thread 1, turn 1, timed by its seq. */
const record = (seq: number, event: EventRecord["event"]): EventRecord =>
  timedRecord(seq, seq, event)

/** A `react` call's start and end: `emoji` on the message at `target`. */
const react = (seq: number, callId: string, target: number, emoji: string) => [
  record(seq, { type: "tool_start", callId, name: "react", input: { emoji } }),
  record(seq + 1, {
    type: "tool_end",
    callId,
    output: "Reacted",
    ok: true,
    reaction: { seq: target, emoji },
  }),
]

/** One finished step of a run, as the activity summary reads it. */
const step = (name: string, kind: ToolCallView["kind"], status: ToolCallView["status"] = "ok") => ({
  name,
  kind,
  status,
  diffs: [],
})

test("a subagent's calls nest under its call, which reports its status", () => {
  const agent = call("agent", { subagent: { task: "Find the bug" } })
  const steps = [call("a", { parentCallId: "agent" }), call("b", { parentCallId: "agent" })]
  const orphan = call("c", { parentCallId: "gone" })

  const nested = nestSubagentSteps([agent, ...steps, orphan, call("d")])

  expect(nested.top.map((entry) => entry.callId)).toEqual(["agent", "c", "d"])
  expect(nested.steps.get("agent")?.map((entry) => entry.callId)).toEqual(["a", "b"])

  expect(subagentStatus(agent, 2)).toBe("Done in 1m 12s · 2 steps")
  expect(subagentStatus({ ...agent, status: "running", endedAt: null }, 4)).toBe(
    "Running · 4 steps",
  )
  expect(subagentStatus({ ...agent, status: "running", endedAt: null }, 0)).toBe("Running")
  expect(subagentStatus({ ...agent, status: "failed", endedAt: 20_000 }, 1)).toBe(
    "Failed after 20s · 1 step",
  )
})

test("tool events fold into a call with its subagent task and times", () => {
  const calls = [
    timedRecord(1, 1000, { type: "tool_start", callId: "x", name: "Task", input: {} }),
    timedRecord(2, 1100, { type: "subagent", callId: "x", task: "Map the repo" }),
    timedRecord(3, 5000, { type: "tool_end", callId: "x", output: "done", ok: true }),
  ].reduce<readonly ToolCallView[]>(reduceToolCalls, [])

  expect(calls[0]).toMatchObject({
    subagent: { task: "Map the repo" },
    startedAt: 1000,
    endedAt: 5000,
    parentCallId: null,
    status: "ok",
  })
})

test("reactions land on user messages by seq, the latest one winning", () => {
  const calls = [
    ...react(2, "a", 1, "👍"),
    ...react(6, "b", 5, "🎉"),
    ...react(8, "c", 1, "❤️"),
  ].reduce<readonly ToolCallView[]>(reduceToolCalls, [])

  expect([...reactionsBySeq(calls)]).toEqual([
    [1, "❤️"],
    [5, "🎉"],
  ])
})

test("a run of calls reads as what was done, in order", () => {
  expect(
    summarizeActivity(
      [
        step("Read a.ts", "read"),
        step("Read b.ts", "read"),
        { ...step("`bun test`", "execute", "failed"), output: "1 test failed: the flaky one" },
        step("web_fetch", null),
        step("linear__create_issue", null),
      ],
      (name) => name.replace("__", " · "),
    ),
  ).toBe(
    "Read 2 files, ran 1 command, fetched 1 page, used linear · create_issue · 1 failed: 1 test failed: the flaky one",
  )
})

test("a failure's reason is plain words, and never a JSON body", () => {
  expect(failureReason('Blocked: A saved Never rule forbids this: "Never delete files".')).toBe(
    'A saved Never rule forbids this: "Never delete files".',
  )
  expect(failureReason('PAUSE AND ASK THE USER FIRST: "Save a reusable skill" (skills)')).toBe(
    "needs your approval",
  )
  expect(failureReason('{"name": "ask_user", "arguments": {"question": "When?"}}')).toBeNull()
  expect(failureReason("\n")).toBeNull()
  expect(failureReason(null)).toBeNull()
  expect(failureReason("x".repeat(200))?.length).toBe(91)
})

test("edits count distinct files and name the file", () => {
  const created = { path: "demo/notes.md", oldText: null, newText: "a" }
  const edited = { path: "demo/notes.md", oldText: "a", newText: "b" }
  const edit = (diffs: (typeof created | typeof edited)[]) => ({
    name: "Editing files",
    kind: "edit" as const,
    status: "ok" as const,
    diffs,
  })

  expect(summarizeActivity([edit([created]), edit([edited])], (name) => name)).toBe("Edited 1 file")
  expect(editLabel([created])).toBe("Created notes.md")
  expect(editLabel([edited])).toBe("Edited notes.md")
})

describe("subagentReport", () => {
  test("drops Claude Code's bookkeeping tags and keeps the report", () => {
    const output =
      "<tools-used-before-summary>Bash</tools-used-before-summary>\n\n/workspace/8 is empty, so the count is **0**."

    expect(subagentReport(output)).toBe("/workspace/8 is empty, so the count is **0**.")
  })

  test("leaves a plain report as it is", () => {
    expect(subagentReport("Found 3 files.")).toBe("Found 3 files.")
  })
})

/** An approval card for call `id`, open unless `extra` says otherwise. */
const card = (id: string, extra: Partial<ApprovalCard> = {}): ApprovalCard => ({
  id,
  threadId: 1,
  turnId: 1,
  action: "Bash",
  detail: "",
  state: "open",
  openedSeq: 0,
  closedSeq: null,
  ...extra,
})

test("a subagent step's card sits in the subagent's row, right under the step", () => {
  const agent = call("agent", { subagent: { task: "Fix it" }, firstSeq: 1 })
  const inner = call("inner", { parentCallId: "agent", subagent: { task: "Look" }, firstSeq: 2 })
  const a = call("a", { parentCallId: "agent", firstSeq: 3 })
  const b = call("b", { parentCallId: "agent", firstSeq: 5 })
  const deep = call("deep", { parentCallId: "inner", firstSeq: 6 })
  const calls = [agent, inner, a, b, deep]

  const cards = [
    // Named by the event, by the step's own id (older events), a nested subagent, and none.
    card("a", { parentCallId: "agent", openedSeq: 4 }),
    card("b", { openedSeq: 7, state: "allowed" }),
    card("deep", { openedSeq: 8 }),
    card("gateway", { openedSeq: 9 }),
    card("lost", { parentCallId: "gone", openedSeq: 10 }),
  ]

  const nested = nestSubagentCards(cards, calls)
  const steps = nestSubagentSteps(calls).steps

  expect(nested.top.map((entry) => entry.id)).toEqual(["gateway", "lost"])
  expect(nested.inside.get("agent")?.map((entry) => entry.id)).toEqual(["a", "b"])
  expect(nested.inside.get("inner")?.map((entry) => entry.id)).toEqual(["deep"])

  const row = subagentRowItems(steps.get("agent") ?? [], nested.inside.get("agent") ?? [])
  const lines = row.map((item) =>
    item.kind === "step" ? item.call.callId : `card ${item.card.id}`,
  )

  expect(lines).toEqual(["inner", "a", "card a", "b", "card b"])

  // A card for no listed step keeps its place by when it opened.
  const loose = subagentRowItems([a, b], [card("x", { openedSeq: 4 })])

  expect(loose.map((item) => item.kind)).toEqual(["step", "card", "step"])

  // The open card in the nested subagent keeps both rows open; answered ones do not.
  expect(subagentWaits("agent", steps, nested.inside)).toBe(true)
  expect(subagentWaits("inner", steps, nested.inside)).toBe(true)

  const answered = new Map([["agent", [card("b", { state: "denied" })]]])

  expect(subagentWaits("agent", steps, answered)).toBe(false)
})
