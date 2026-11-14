import type { ApprovalMode } from "@kriyabot/protocol/bot-socket"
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
  /** The chat's composer mode; unset asks as the rules say. */
  approvalMode?: ApprovalMode
}

/**
 * A CLI's change to one file inside the bot's folder: `cliScope` keeps such paths relative, so an
 * absolute path, a home path, a parent path or a hashed long scope never counts.
 */
const FOLDER_EDIT = /^cli:(?:edit|delete|move):(?![/~#]|\.\.)/

/** Whether a call the rules would ask about runs without a card in a chat of this mode. */
export function allowedByMode(mode: ApprovalMode, tool: Pick<ToolDef, "actionClass">): boolean {
  if (mode === "full") return true

  return mode === "edits" && FOLDER_EDIT.test(tool.actionClass)
}

/**
 * The single rule check for every tool call. A saved rule for the tool's action class wins, then
 * the tool's own `defaultMode`, then the effect default. In the background, "ask" becomes "block"
 * unless the tool only reads; in a chat, its approval mode may turn "ask" into "allow".
 */
export function decide(
  rules: ReadonlyMap<string, RuleMode>,
  tool: Pick<ToolDef, "actionClass" | "effect" | "defaultMode">,
  context: DecideContext,
): RuleMode {
  const mode = rules.get(tool.actionClass) ?? tool.defaultMode ?? DEFAULT_MODES[tool.effect]

  if (mode !== "ask") return mode

  if (context.background) return tool.effect === "read" ? "allow" : "block"

  const relaxed = allowedByMode(context.approvalMode ?? "ask", tool)

  return relaxed ? "allow" : "ask"
}
