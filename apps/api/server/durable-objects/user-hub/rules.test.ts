import { expect, test } from "bun:test"

import { RULE_TOOLS } from "@vex/core/tools/builtin-catalog"
import type { ToolDef } from "@vex/core/tools/schema"

import { collectRuleTools } from "./rule-tools"

const GMAIL_SEND: ToolDef = {
  name: "gmail__send_email",
  description: "Send an email",
  inputSchema: {},
  effect: "write",
  actionClass: "mcp:gmail",
  origin: { kind: "mcp", serverId: "gmail", toolName: "send_email" },
}

/** The two lookups the real hub makes, in place of its live connectors. */
function hubWith(ownTools: Record<number, ToolDef[]>) {
  return {
    listBots: () => Object.keys(ownTools).map((id) => ({ id: Number(id) })),
    ownToolsOf: async (botId: number) => ownTools[botId] ?? [],
  }
}

test("a team rule can name a tool any bot offers, and a bot rule only the tool that bot offers", async () => {
  const hub = hubWith({ 1: [], 2: [GMAIL_SEND] })

  const team = await collectRuleTools(null, hub)
  const scopedToMaya = await collectRuleTools(1, hub)
  const scopedToSam = await collectRuleTools(2, hub)

  expect(team.map((def) => def.name)).toContain("gmail__send_email")
  expect(scopedToMaya.map((def) => def.name)).not.toContain("gmail__send_email")
  expect(scopedToSam.map((def) => def.name)).toContain("gmail__send_email")
  expect(team.slice(0, RULE_TOOLS.length).map((def) => def.name)).toEqual(
    RULE_TOOLS.map((def) => def.name),
  )
})
