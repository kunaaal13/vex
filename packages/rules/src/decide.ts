import type { ToolDef, ToolEffect } from "@kriyabot/protocol/tool-catalog"

export type RuleMode = "allow" | "ask" | "block"

/** What happens without a saved rule: reading runs, anything that changes the world asks first. */
export const DEFAULT_MODES: Readonly<Record<ToolEffect, RuleMode>> = {
  read: "allow",
  write: "ask",
  destructive: "ask",
}

/**
 * The tool output a blocked call returns, so the model and anything reading the event log can tell
 * a block from an ordinary failure.
 */
export const BLOCKED_OUTPUT = "Blocked by this bot's rules"

export interface DecideContext {
  /** Routines, check-ins, email and webhooks: nobody is watching to answer a card. */
  background: boolean
}

/**
 * The single rule check for every tool call. A saved rule for the tool's action class wins, then
 * the tool's own `defaultMode`, then the effect default. In the background, "ask" becomes "block" unless the tool only reads.
 */
export function decide(
  rules: ReadonlyMap<string, RuleMode>,
  tool: Pick<ToolDef, "actionClass" | "effect" | "defaultMode">,
  context: DecideContext,
): RuleMode {
  const mode = rules.get(tool.actionClass) ?? tool.defaultMode ?? DEFAULT_MODES[tool.effect]

  if (mode !== "ask" || !context.background) return mode

  return tool.effect === "read" ? "allow" : "block"
}
