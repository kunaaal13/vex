import { z } from "zod"

/**
 * What a model costs on one engine, in USD per million tokens. Subscription engines (Codex,
 * Claude Code) run on the user's plan, so they never carry a per-token price.
 */
export const ModelPrice = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("metered"),
    inputPerM: z.number().nonnegative(),
    outputPerM: z.number().nonnegative(),
    cacheReadPerM: z.number().nonnegative().optional(),
  }),
  z.object({ kind: z.literal("plan"), plan: z.enum(["ChatGPT", "Claude"]) }),
  z.object({ kind: z.literal("unknown") }),
])

export type ModelPrice = z.infer<typeof ModelPrice>

/**
 * Facts about one model on one engine, from models.dev (`@vex/engines/model-facts`). The
 * price comes from the engine's own provider entry, so the same model can differ per engine.
 */
export const ModelFacts = z.object({
  /** Context window, in tokens. */
  context: z.number().nonnegative(),
  /** Longest reply, in tokens. */
  maxOutput: z.number().nonnegative(),
  /** Which file kinds the model reads raw, besides text. */
  input: z.object({
    image: z.boolean(),
    pdf: z.boolean(),
    audio: z.boolean(),
    video: z.boolean(),
  }),
  toolCall: z.boolean(),
  reasoning: z.boolean(),
  /** Reasoning effort levels the model takes, when it lists them. */
  efforts: z.array(z.string()).optional(),
  price: ModelPrice,
})

export type ModelFacts = z.infer<typeof ModelFacts>

/** One model an engine offers, as a picker shows it. */
export const ModelInfo = z.object({
  id: z.string(),
  label: z.string(),
  /** Whether the provider says the model can call tools; undefined when it does not say. */
  toolCalling: z.boolean().optional(),
  /** models.dev facts for this model on this engine; absent when models.dev does not know it. */
  facts: ModelFacts.optional(),
})

export type ModelInfo = z.infer<typeof ModelInfo>

export const ListModelsInput = z.object({ engineId: z.string().min(1) })

export type ListModelsInput = z.infer<typeof ListModelsInput>

/** One model on one engine, to look up its facts (`model` may carry a `[level]` suffix). */
export const ModelFactsInput = z.object({
  engineId: z.string().min(1).max(64),
  model: z.string().min(1).max(300),
})

export type ModelFactsInput = z.infer<typeof ModelFactsInput>

/** One Workers AI model id, without any `[level]` suffix, to check it can run a chat. */
export const WorkersModelInput = z.object({ model: z.string().trim().min(1).max(200) })

export type WorkersModelInput = z.infer<typeof WorkersModelInput>
