import { z } from "zod"

import { DenyReason, MAX_REPLY_LENGTH } from "../chat/events"
import { ThreadId } from "../chat/ids"

/**
 * Settle an open approval card. `reason` goes with a denial only, as the user's words. `turn`
 * allows this call and later ones of the same kind for the rest of the turn.
 */
export const AnswerInput = z.object({
  cardId: z.string().min(1),
  decision: z.enum(["allow", "deny", "always", "turn"]),
  reason: DenyReason.optional(),
  /** A question card's answer (`ask_user`): a choice's label or the user's own words. */
  reply: z.string().trim().min(1).max(MAX_REPLY_LENGTH).optional(),
})

export type AnswerInput = z.input<typeof AnswerInput>

export const RuleMode = z.enum(["allow", "ask", "block"])

export type RuleMode = z.infer<typeof RuleMode>

/** Save a rule for an action class (`mcp:<server>`, …); `null` removes it, back to the default. */
export const SetRuleInput = z.object({
  actionClass: z.string().min(1).max(100),
  mode: RuleMode.nullable(),
})

export type SetRuleInput = z.infer<typeof SetRuleInput>

/**
 * How much a chat asks before its bot acts (the composer's mode): `ask` follows the rules,
 * `edits` also lets a CLI change files in the bot's folder without a card, `full` turns every
 * ask into allow. Saved blocks and background turns are never relaxed.
 */
export const ApprovalMode = z.enum(["ask", "edits", "full"])

export type ApprovalMode = z.infer<typeof ApprovalMode>
export const SetApprovalModeInput = z.object({ threadId: ThreadId, mode: ApprovalMode })

export type SetApprovalModeInput = z.infer<typeof SetApprovalModeInput>
