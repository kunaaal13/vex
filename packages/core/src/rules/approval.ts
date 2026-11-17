import type { ToolDef } from "../protocol/tool-catalog"
import { decide, type DecideContext, type RuleMode, turnApprovalKey } from "./decide"

/** Turn-local grants and restrictions applied after saved rules and composer mode. */
export interface ApprovalContext extends DecideContext {
  readOnly: boolean
  interactive: boolean
  preApproved: string | null
  declined: ReadonlySet<string>
  allowedThisTurn: ReadonlySet<string>
}

/** The adapter's next action; only `preapproved` consumes its one-call Desk grant. */
export type ApprovalDisposition =
  | "read-only"
  | "block"
  | "interactive"
  | "declined"
  | "preapproved"
  | "allow"
  | "ask"

/** Resolves restrictions, user interaction and turn grants in their permission precedence. */
export function approvalDisposition(
  rules: ReadonlyMap<string, RuleMode>,
  tool: Pick<ToolDef, "name" | "actionClass" | "effect" | "defaultMode">,
  context: ApprovalContext,
): ApprovalDisposition {
  if (context.readOnly && tool.effect !== "read") return "read-only"

  const mode = decide(rules, tool, context)

  if (mode === "block") return "block"

  // Interactive cards require the user's own action, even under a saved allow or turn grant.
  if (context.interactive) return "interactive"

  if (mode === "allow") return "allow"

  if (context.declined.has(tool.actionClass)) return "declined"

  if (context.preApproved === tool.name) return "preapproved"

  if (context.allowedThisTurn.has(turnApprovalKey(tool))) return "allow"

  return "ask"
}
