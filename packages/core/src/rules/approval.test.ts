import { expect, test } from "bun:test"

import type { ToolDef } from "../protocol/tool-catalog"
import { approvalDisposition, type ApprovalContext, type ApprovalDisposition } from "./approval"
import type { RuleMode } from "./decide"

const tool: ToolDef = {
  name: "send_message",
  description: "Send a message",
  inputSchema: {},
  effect: "write",
  actionClass: "message:send",
  origin: { kind: "builtin" },
}

const context: ApprovalContext = {
  background: false,
  readOnly: false,
  interactive: false,
  preApproved: null,
  declined: new Set(),
  allowedThisTurn: new Set(),
}

test("a saved block wins over an interactive card and every turn grant", () => {
  const rules = new Map<string, RuleMode>([[tool.actionClass, "block"]])

  expect(
    approvalDisposition(rules, tool, {
      ...context,
      interactive: true,
      preApproved: tool.name,
      allowedThisTurn: new Set(["tool:send_message"]),
    }),
  ).toBe("block")
})

interface PolicyCase {
  name: string
  tool?: Partial<ToolDef>
  context?: Partial<ApprovalContext>
  rules?: [string, RuleMode][]
  expected: ApprovalDisposition
}

const cases: PolicyCase[] = [
  {
    name: "read-only rejects writes before interactive and saved allows",
    context: { readOnly: true, interactive: true },
    rules: [[tool.actionClass, "allow"]],
    expected: "read-only",
  },
  {
    name: "read-only permits reads",
    tool: { effect: "read" },
    context: { readOnly: true },
    expected: "allow",
  },
  { name: "foreground writes ask by default", expected: "ask" },
  { name: "destructive calls ask by default", tool: { effect: "destructive" }, expected: "ask" },
  {
    name: "background writes block before interaction",
    context: { background: true, interactive: true },
    expected: "block",
  },
  {
    name: "explicitly allowed background writes run",
    context: { background: true },
    rules: [[tool.actionClass, "allow"]],
    expected: "allow",
  },
  {
    name: "background asking reads run",
    tool: { effect: "read", defaultMode: "ask" },
    context: { background: true },
    expected: "allow",
  },
  {
    name: "interaction precedes declined actions and Desk grants",
    context: { interactive: true, declined: new Set([tool.actionClass]), preApproved: tool.name },
    expected: "interactive",
  },
  {
    name: "full mode still requires interactive action",
    context: { interactive: true, approvalMode: "full" },
    expected: "interactive",
  },
  {
    name: "saved allows precede declined actions without consuming Desk grants",
    rules: [[tool.actionClass, "allow"]],
    context: { declined: new Set([tool.actionClass]), preApproved: tool.name },
    expected: "allow",
  },
  {
    name: "full mode precedes declined actions without consuming Desk grants",
    context: {
      approvalMode: "full",
      declined: new Set([tool.actionClass]),
      preApproved: tool.name,
    },
    expected: "allow",
  },
  {
    name: "declined actions precede both turn grants",
    context: {
      declined: new Set([tool.actionClass]),
      preApproved: tool.name,
      allowedThisTurn: new Set(["tool:send_message"]),
    },
    expected: "declined",
  },
  {
    name: "Desk approval consumes only an exact matching asking tool",
    context: { preApproved: tool.name },
    expected: "preapproved",
  },
  {
    name: "Desk approval is consumed even when a turn grant also covers the call",
    context: { preApproved: tool.name, allowedThisTurn: new Set(["tool:send_message"]) },
    expected: "preapproved",
  },
  {
    name: "Desk approval never covers another tool",
    context: { preApproved: "other_tool" },
    expected: "ask",
  },
  {
    name: "turn approval covers the named tool",
    context: { allowedThisTurn: new Set(["tool:send_message"]) },
    expected: "allow",
  },
  {
    name: "turn approval does not cover another tool",
    context: { allowedThisTurn: new Set(["tool:other_tool"]) },
    expected: "ask",
  },
  {
    name: "saved block beats full mode and grants",
    rules: [[tool.actionClass, "block"]],
    context: { approvalMode: "full", allowedThisTurn: new Set(["tool:send_message"]) },
    expected: "block",
  },
  {
    name: "CLI edits share the edit-kind turn grant",
    tool: { name: "edit file", actionClass: "cli:edit:src/main.ts" },
    context: { allowedThisTurn: new Set(["cli:edit"]) },
    expected: "allow",
  },
  {
    name: "CLI commands require exact turn grants",
    tool: { name: "run command", actionClass: "cli:execute:rm file" },
    context: { allowedThisTurn: new Set(["cli:execute:ls"]) },
    expected: "ask",
  },
  {
    name: "CLI exact command grants run",
    tool: { name: "run command", actionClass: "cli:execute:ls" },
    context: { allowedThisTurn: new Set(["cli:execute:ls"]) },
    expected: "allow",
  },
  {
    name: "CLI delete grants remain exact",
    tool: { name: "delete file", actionClass: "cli:delete:src/main.ts" },
    context: { allowedThisTurn: new Set(["cli:delete"]) },
    expected: "ask",
  },
  {
    name: "edits mode relaxes CLI edits",
    tool: { name: "edit file", actionClass: "cli:edit:src/main.ts" },
    context: { approvalMode: "edits" },
    expected: "allow",
  },
]

test.each(cases)("$name", (entry) => {
  expect(
    approvalDisposition(
      new Map(entry.rules),
      { ...tool, ...entry.tool },
      { ...context, ...entry.context },
    ),
  ).toBe(entry.expected)
})
