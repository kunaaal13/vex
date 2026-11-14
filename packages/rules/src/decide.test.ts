import { expect, test } from "bun:test"

import { type RuleMode, decide } from "./decide"

const NO_RULES = new Map<string, RuleMode>()

const edit = (scope: string) => ({ actionClass: `cli:edit:${scope}`, effect: "write" as const })

const command = { actionClass: "cli:execute:rm -rf build", effect: "destructive" as const }

test("ask mode follows the rules", () => {
  expect(decide(NO_RULES, edit("src/a.ts"), { background: false })).toBe("ask")
  expect(decide(NO_RULES, edit("src/a.ts"), { background: false, approvalMode: "ask" })).toBe("ask")
})

test("edits mode allows file changes inside the bot's folder only", () => {
  const chat = { background: false, approvalMode: "edits" as const }

  expect(decide(NO_RULES, edit("src/a.ts"), chat)).toBe("allow")
  expect(
    decide(NO_RULES, { actionClass: "cli:delete:notes.md", effect: "destructive" }, chat),
  ).toBe("allow")
  expect(decide(NO_RULES, edit("/etc/hosts"), chat)).toBe("ask")
  expect(decide(NO_RULES, edit("~/.ssh/config"), chat)).toBe("ask")
  expect(decide(NO_RULES, edit("../other/a.ts"), chat)).toBe("ask")
  expect(decide(NO_RULES, edit("#1a2b3c4d"), chat)).toBe("ask")
  expect(decide(NO_RULES, command, chat)).toBe("ask")
})

test("full mode allows every ask but keeps saved blocks", () => {
  const chat = { background: false, approvalMode: "full" as const }
  const blocked = new Map<string, RuleMode>([[command.actionClass, "block"]])

  expect(decide(NO_RULES, command, chat)).toBe("allow")
  expect(decide(blocked, command, chat)).toBe("block")
})

test("background turns are never relaxed by a chat's mode", () => {
  const background = { background: true, approvalMode: "full" as const }

  expect(decide(NO_RULES, command, background)).toBe("block")
  expect(decide(NO_RULES, { actionClass: "web", effect: "read" }, background)).toBe("allow")
})
