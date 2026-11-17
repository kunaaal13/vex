import { expect, test } from "bun:test"

import type { RequestPermissionRequest, SessionUpdate } from "@agentclientprotocol/sdk"

import {
  cliCommands,
  eventsFromUpdate,
  parentCallOf,
  permissionAsk,
  subagentTask,
  updateState,
} from "./acp-events"

test("the CLI's command list becomes a commands event, without leading slashes", () => {
  const update: SessionUpdate = {
    sessionUpdate: "available_commands_update",
    availableCommands: [
      { name: "compact", description: "Clear history but keep a summary", input: null },
      { name: "/review", description: "Review a PR", input: { hint: "PR number" } },
      { name: " ", description: "nothing" },
    ],
  }

  expect(eventsFromUpdate(update)).toEqual([
    {
      type: "commands",
      commands: [
        { name: "compact", description: "Clear history but keep a summary" },
        { name: "review", description: "Review a PR", hint: "PR number" },
      ],
    },
  ])

  expect(cliCommands([])).toEqual([])
})

test("parentCallOf reads Claude Code's parent tool use id and nothing else", () => {
  expect(parentCallOf({ claudeCode: { parentToolUseId: "toolu_1" } })).toBe("toolu_1")
  expect(parentCallOf({ claudeCode: { toolName: "Bash" } })).toBeNull()
  expect(parentCallOf({ parentToolUseId: "toolu_1" })).toBeNull()
  expect(parentCallOf(null)).toBeNull()
  expect(parentCallOf(undefined)).toBeNull()
})

/** Claude Code asking to run a command, with `meta` on its tool call. */
const bashAsk = (meta: { [key: string]: unknown }): RequestPermissionRequest => ({
  sessionId: "s",
  options: [],
  toolCall: { toolCallId: "toolu_2", title: "Bash", kind: "execute", _meta: meta },
})

test("a subagent step's permission ask names the subagent's call", () => {
  expect(
    permissionAsk(bashAsk({ claudeCode: { parentToolUseId: "toolu_1" } }), "").parentCallId,
  ).toBe("toolu_1")
  expect(permissionAsk(bashAsk({ claudeCode: { toolName: "Bash" } }), "").parentCallId).toBeNull()
})

test("subagentTask names the task of Claude Code's Agent and Codex's spawnAgent calls only", () => {
  const agent = { _meta: { claudeCode: { toolName: "Agent" } } }

  expect(subagentTask({ ...agent, title: "Task", rawInput: {} })).toBe("")
  expect(subagentTask({ ...agent, title: "Find the bug", rawInput: {} })).toBe("Find the bug")
  expect(
    subagentTask({
      ...agent,
      title: "Task",
      rawInput: { description: "Map the repo", prompt: "x" },
    }),
  ).toBe("Map the repo")
  expect(
    subagentTask({ title: "spawnAgent", rawInput: { prompt: "Check the tests\nthen report" } }),
  ).toBe("Check the tests")
  expect(
    subagentTask({ title: "Read a.ts", rawInput: {}, _meta: { claudeCode: { toolName: "Read" } } }),
  ).toBeNull()
})

test("a subagent's calls carry their parent; its words stay out of the reply", () => {
  const state = updateState()

  const start = eventsFromUpdate(
    {
      sessionUpdate: "tool_call",
      toolCallId: "toolu_1",
      title: "Task",
      kind: "think",
      status: "pending",
      rawInput: {},
      _meta: { claudeCode: { toolName: "Agent" } },
    },
    state,
  )

  expect(start.map((event) => event.type)).toEqual(["tool_start", "subagent"])
  expect(start[1]).toEqual({ type: "subagent", callId: "toolu_1", task: "" })

  // The streamed input names the task, once.
  const named: SessionUpdate = {
    sessionUpdate: "tool_call_update",
    toolCallId: "toolu_1",
    title: "Find the flaky test",
    rawInput: { description: "Find the flaky test" },
  }

  expect(eventsFromUpdate(named, state)).toEqual([
    { type: "subagent", callId: "toolu_1", task: "Find the flaky test" },
  ])
  expect(eventsFromUpdate(named, state)).toEqual([])

  const step = eventsFromUpdate(
    {
      sessionUpdate: "tool_call",
      toolCallId: "toolu_2",
      title: "Read a.ts",
      kind: "read",
      status: "pending",
      rawInput: { file_path: "a.ts" },
      _meta: { claudeCode: { toolName: "Read", parentToolUseId: "toolu_1" } },
    },
    state,
  )

  expect(step).toEqual([
    {
      type: "tool_start",
      callId: "toolu_2",
      name: "Read a.ts",
      input: { file_path: "a.ts" },
      kind: "read",
      parentCallId: "toolu_1",
    },
  ])

  const words = eventsFromUpdate(
    {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Looking at a.ts" },
      _meta: { claudeCode: { parentToolUseId: "toolu_1" } },
    },
    state,
  )

  expect(words).toEqual([])

  const done = eventsFromUpdate(
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "toolu_1",
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "It was a race." } }],
    },
    state,
  )

  expect(done).toEqual([
    { type: "tool_end", callId: "toolu_1", ok: true, output: "It was a race." },
  ])
})
