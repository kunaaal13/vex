import { z } from "zod"

import { DenyReason, MAX_REPLY_LENGTH } from "../chat/events"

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
