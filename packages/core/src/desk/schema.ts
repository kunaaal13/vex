import { z } from "zod"

import { ThreadId, TurnId } from "../chat/ids"

/** At most this many sources and actions per card. */
export const DESK_MAX_SOURCES = 3
export const DESK_MAX_ACTIONS = 3

/** A decision offers between two and three choices. */
export const DESK_MIN_DECISION_OPTIONS = 2
export const DESK_MAX_DECISION_OPTIONS = 3

/** A link the card's finding came from. */
export const DeskSource = z.object({
  label: z.string().trim().min(1).max(80),
  url: z.url().regex(/^https?:\/\//),
})

export type DeskSource = z.infer<typeof DeskSource>

/**
 * Marks a stored action that came from a decision. Its presence is the marker on every choice;
 * only the recommended choice carries the reason the bot gave for recommending it.
 */
export const DeskActionDecision = z.object({
  recommendation: z.string().min(1).max(400).optional(),
})

export type DeskActionDecision = z.infer<typeof DeskActionDecision>

/**
 * Something the bot offers to do, shown as a button. Tapping it starts a turn in the card's chat
 * that does `prompt`; `tool`, when set, is allowed once in that turn without another card, since
 * the user saw `preview` (the draft) first. `decision` marks a choice from a decision card.
 */
export const DeskAction = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1).max(40),
  prompt: z.string().trim().min(1).max(2000),
  preview: z.string().max(4000).optional(),
  tool: z.string().min(1).max(64).optional(),
  decision: DeskActionDecision.optional(),
})

export type DeskAction = z.infer<typeof DeskAction>

/** One choice on a decision card: its button text and what picking it means. */
export const DeskDecisionOption = z.object({
  label: z.string().trim().min(1).max(40),
  impact: z.string().trim().min(1).max(2000),
})

export type DeskDecisionOption = z.infer<typeof DeskDecisionOption>

/** A background choice: two or three distinct options, one recommended with a reason. */
export const DeskDecision = z
  .object({
    options: z
      .array(DeskDecisionOption)
      .min(DESK_MIN_DECISION_OPTIONS)
      .max(DESK_MAX_DECISION_OPTIONS),
    /** One-based position of the recommended choice in `options`. */
    recommended: z.int().min(1).max(DESK_MAX_DECISION_OPTIONS),
    whyRecommended: z.string().trim().min(1).max(300),
  })
  .refine(
    (decision) => {
      const labels = decision.options.map((option) =>
        option.label.toLowerCase().replace(/\s+/g, " "),
      )

      return new Set(labels).size === labels.length
    },
    { message: "Decision choices need distinct labels", path: ["options"] },
  )
  .refine((decision) => decision.recommended <= decision.options.length, {
    message: "Recommended choice must be one of the options",
    path: ["recommended"],
  })

export type DeskDecision = z.infer<typeof DeskDecision>

/** Open until the user acts on it, dismisses it, or snoozes it (then open again at `snoozeUntil`). */
export const DeskStatus = z.enum(["open", "acted", "dismissed", "snoozed"])

export type DeskStatus = z.infer<typeof DeskStatus>

/**
 * A finding a bot put on the user's Desk (Inbox): one line of what it is, why it matters now, what
 * the bot found, its sources and up to three actions. A card with actions needs the user.
 */
export const DeskCard = z.object({
  id: z.string().min(1),
  botId: z.int().positive(),
  threadId: ThreadId,
  turnId: TurnId,
  title: z.string(),
  why: z.string(),
  found: z.string(),
  sources: z.array(DeskSource),
  actions: z.array(DeskAction),
  status: DeskStatus,
  snoozeUntil: z.int().nullable(),
  createdAt: z.int(),
  /** The action the user took, once acted. */
  actedActionId: z.string().nullable(),
  /** The turn the action started, once acted (null if it was queued). */
  actedTurnId: z.int().nullable(),
})

export type DeskCard = z.infer<typeof DeskCard>

/** What a bot's `desk_post` call carries; the hub adds identity and ids. */
export const PostDeskCardInput = z
  .object({
    title: z.string().trim().min(1).max(120),
    why: z.string().trim().min(1).max(300),
    found: z.string().trim().min(1).max(600),
    sources: z.array(DeskSource).max(DESK_MAX_SOURCES).default([]),
    actions: z
      .array(DeskAction.omit({ id: true, decision: true }))
      .max(DESK_MAX_ACTIONS)
      .default([]),
    /** A choice for the user instead of actions; never combined with a nonempty actions list. */
    decision: DeskDecision.optional(),
  })
  .refine((card) => !card.decision || card.actions.length === 0, {
    message: "A card with a decision cannot also have actions",
    path: ["decision"],
  })

export type PostDeskCardInput = z.infer<typeof PostDeskCardInput>

/** DO RPC from a BotAgent: a validated `desk_post` call, with identity from the BotAgent. */
export const BotDeskPostInput = z.object({
  botId: z.int().positive(),
  threadId: ThreadId,
  turnId: TurnId,
  callId: z.string().min(1).max(200),
  card: PostDeskCardInput,
})

export type BotDeskPostInput = z.infer<typeof BotDeskPostInput>

/** The user tapped one of a card's actions. */
export const ActOnDeskCardInput = z.object({
  cardId: z.string().min(1),
  actionId: z.string().min(1),
})

export type ActOnDeskCardInput = z.infer<typeof ActOnDeskCardInput>

/** Dismiss a card, or snooze it until `until` (epoch ms). */
export const UpdateDeskCardInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("dismiss"), cardId: z.string().min(1) }),
  z.object({ type: z.literal("snooze"), cardId: z.string().min(1), until: z.int().positive() }),
])

export type UpdateDeskCardInput = z.infer<typeof UpdateDeskCardInput>

/** DO RPC to a BotAgent: run a card's action as a turn in its chat. */
export const DeskRunInput = z.object({
  threadId: ThreadId,
  text: z.string().min(1),
  clientId: z.string().min(1).max(64),
  decision: z.boolean().optional(),
  tool: z.string().min(1).max(64).nullable(),
})

export type DeskRunInput = z.infer<typeof DeskRunInput>

/** The UserHub's broadcast whenever a card changes: every open and recently closed card. */
export const DeskMessage = z.object({ type: z.literal("desk"), cards: z.array(DeskCard) })

export type DeskMessage = z.infer<typeof DeskMessage>
