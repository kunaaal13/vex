import { describe, expect, test } from "bun:test"

import type { EventRecord } from "@kriyabot/protocol/event-log"

import {
  editLabel,
  nestSubagentSteps,
  reduceToolCalls,
  subagentReport,
  subagentStatus,
  summarizeActivity,
  type ToolCallView,
} from "./tool-calls"

test("a subagent's calls nest under its call, which reports its status", () => {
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
    clipped: false,
    kind: null,
    diffs: [],
    startedAt: 0,
    endedAt: 72_000,
    parentCallId: null,
    subagent: null,
    ...extra,
  })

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
  const record = (seq: number, at: number, event: EventRecord["event"]): EventRecord => ({
    seq,
    threadId: 1,
    turnId: 1,
    at,
    event,
  })

  const calls = [
    record(1, 1000, { type: "tool_start", callId: "x", name: "Task", input: {} }),
    record(2, 1100, { type: "subagent", callId: "x", task: "Map the repo" }),
    record(3, 5000, { type: "tool_end", callId: "x", output: "done", ok: true }),
  ].reduce<readonly ToolCallView[]>(reduceToolCalls, [])

  expect(calls[0]).toMatchObject({
    subagent: { task: "Map the repo" },
    startedAt: 1000,
    endedAt: 5000,
    parentCallId: null,
    status: "ok",
  })
})

test("a run of calls reads as what was done, in order", () => {
  const call = (
    name: string,
    kind: ToolCallView["kind"],
    status: ToolCallView["status"] = "ok",
  ) => ({
    name,
    kind,
    status,
    diffs: [],
  })

  expect(
    summarizeActivity(
      [
        call("Read a.ts", "read"),
        call("Read b.ts", "read"),
        call("`bun test`", "execute", "failed"),
        call("web_fetch", null),
        call("linear__create_issue", null),
      ],
      (name) => name.replace("__", " · "),
    ),
  ).toBe("Read 2 files, ran 1 command, fetched 1 page, used linear · create_issue · 1 failed")
})

test("edits count distinct files and name the file", () => {
  const created = { path: "demo/notes.md", oldText: null, newText: "a" }
  const edited = { path: "demo/notes.md", oldText: "a", newText: "b" }
  const call = (diffs: (typeof created | typeof edited)[]) => ({
    name: "Editing files",
    kind: "edit" as const,
    status: "ok" as const,
    diffs,
  })

  expect(summarizeActivity([call([created]), call([edited])], (name) => name)).toBe("Edited 1 file")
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
