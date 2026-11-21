import { BotId } from "@vex/core/bots/schema"
import { z } from "zod"

import { BotLook } from "../bots/avatars"
import { ThreadId } from "./ids"

/**
 * Second opinion: another bot (or the same bot on another engine or model) joins one chat as a
 * read-only guest. Each round the guest answers once and the host responds once.
 */

/** The most a second opinion's question may hold. */
export const MAX_OPINION_QUESTION = 4_000

/** The guest as the chat shows it: a snapshot taken when the second opinion started. */
export const OpinionGuest = z.object({
  botId: BotId,
  name: z.string().max(120),
  avatar: BotLook,
  /** Engine and model in words ("Codex · gpt-5.5"). */
  model: z.string().max(200),
})

export type OpinionGuest = z.infer<typeof OpinionGuest>

/** A guest's answer, posted in the host's chat. `question` is set on the first round's. */
export const GuestSpeaker = OpinionGuest.extend({
  kind: z.literal("guest"),
  round: z.int().positive(),
  question: z.string().max(MAX_OPINION_QUESTION).optional(),
})

/** What a closed second opinion concluded, posted in the host's chat; `name` is the guest's. */
export const ConclusionsSpeaker = z.object({
  kind: z.literal("conclusions"),
  name: z.string().max(120),
})

/** Who said a message the user did not write, when one appears among theirs. */
export const MessageSpeaker = z.discriminatedUnion("kind", [GuestSpeaker, ConclusionsSpeaker])

export type MessageSpeaker = z.infer<typeof MessageSpeaker>

/**
 * Where a second opinion stands: the guest answering, the host responding, waiting for the user
 * (Continue or Close), writing its conclusions, or closed.
 */
export const OpinionPhase = z.enum(["guest", "host", "waiting", "closing", "closed"])

export type OpinionPhase = z.infer<typeof OpinionPhase>

/** A chat's open second opinion, as the composer strip shows it. */
export const SecondOpinion = z.object({
  id: z.int().positive(),
  threadId: ThreadId,
  guest: OpinionGuest,
  round: z.int().positive(),
  maxRounds: z.int().positive(),
  phase: OpinionPhase,
  /** Why the guest's last answer did not come; Continue asks again. */
  failed: z.string().nullable(),
  canContinue: z.boolean(),
})

export type SecondOpinion = z.infer<typeof SecondOpinion>

/**
 * Start a second opinion in a chat. `engineId` and `model` run the guest on another engine or
 * model than its own (both or neither); the same bot needs one. An empty `question` asks the
 * guest to review the last answer.
 */
export const StartSecondOpinionInput = z
  .object({
    threadId: ThreadId,
    guestBotId: BotId,
    engineId: z.string().min(1).max(40).nullable(),
    model: z.string().min(1).max(200).nullable(),
    question: z.string().trim().max(MAX_OPINION_QUESTION),
  })
  .refine((input) => (input.engineId === null) === (input.model === null), {
    message: "Pick both an engine and a model, or neither",
    path: ["model"],
  })

export type StartSecondOpinionInput = z.input<typeof StartSecondOpinionInput>

/** The most a guest's brief may hold, in characters. */
export const MAX_GUEST_BRIEF = 32_000

/**
 * DO RPC from the host bot to the guest bot: answer one round, read-only, in the guest's
 * "Second opinion · <host>" chat. `attempt` tells a retried round from the first try.
 */
export const GuestOpinionInput = z.object({
  hostBotId: BotId,
  hostName: z.string().max(120),
  opinionId: z.int().positive(),
  round: z.int().positive(),
  attempt: z.int().nonnegative(),
  engineId: z.string().min(1).max(40).nullable(),
  model: z.string().min(1).max(200).nullable(),
  text: z.string().min(1).max(MAX_GUEST_BRIEF),
})

export type GuestOpinionInput = z.infer<typeof GuestOpinionInput>

/** The guest's answer to one round. */
export const GuestOpinion = z.object({
  text: z.string(),
  /** This round was asked already and its turn is still running: the first ask gets the answer. */
  running: z.boolean().optional(),
})

export type GuestOpinion = z.infer<typeof GuestOpinion>

/** A chat's second opinion changed (null: none open). */
export const SecondOpinionMessage = z.object({
  type: z.literal("opinion"),
  threadId: ThreadId,
  opinion: SecondOpinion.nullable(),
})
