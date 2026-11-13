import type { ModelFacts, ModelInfo, ModelPrice } from "@kriyabot/protocol/hub-socket"
import { isObject, isUndefined } from "@kriyabot/shared/guards"
import { z } from "zod"

/**
 * Pure: models.dev (`https://models.dev/api.json`) → per-engine `ModelFacts`. The fetch and cache
 * live in `models-dev.ts`; this file only parses, trims and looks up.
 */

/** Where models.dev publishes its catalog. */
export const MODELS_DEV_URL = "https://models.dev/api.json"

/** The models.dev providers Kriyabot engines map to; everything else is trimmed away. */
export const MODELS_DEV_PROVIDERS = [
  "cloudflare-workers-ai",
  "anthropic",
  "openai",
  "google",
  "openrouter",
] as const

/** One models.dev provider id that some engine maps to. */
export type ModelsDevProvider = (typeof MODELS_DEV_PROVIDERS)[number]

/** How an engine reads models.dev: whose entry holds its models, and how it bills. */
interface FactSource {
  provider: ModelsDevProvider
  /** `metered`: the price is the provider entry's own. A plan engine never shows a token price. */
  billing: { kind: "metered" } | { kind: "plan"; plan: "ChatGPT" | "Claude" }
  /** CLI model aliases (`sonnet`, `opus`) resolve to the newest model of that family. */
  aliases?: boolean
}

/**
 * Engine id → models.dev source. Subscription CLIs take capabilities from the vendor's API entry
 * but bill as the user's plan, so a direct-API price never shows for them.
 */
export const FACT_SOURCES: ReadonlyMap<string, FactSource> = new Map(
  Object.entries({
    "workers-ai": { provider: "cloudflare-workers-ai", billing: { kind: "metered" } },
    anthropic: { provider: "anthropic", billing: { kind: "metered" } },
    openai: { provider: "openai", billing: { kind: "metered" } },
    google: { provider: "google", billing: { kind: "metered" } },
    openrouter: { provider: "openrouter", billing: { kind: "metered" } },
    codex: { provider: "openai", billing: { kind: "plan", plan: "ChatGPT" } },
    "claude-code": {
      provider: "anthropic",
      billing: { kind: "plan", plan: "Claude" },
      aliases: true,
    },
  } satisfies Record<string, FactSource>),
)

/** The subset of one models.dev model entry Kriyabot reads; unknown keys are dropped. */
export const ModelsDevModel = z.object({
  id: z.string(),
  family: z.string().optional(),
  reasoning: z.boolean().default(false),
  reasoning_options: z
    .array(z.object({ type: z.string(), values: z.array(z.string()).optional() }))
    .optional(),
  tool_call: z.boolean().default(false),
  modalities: z.object({ input: z.array(z.string()) }).optional(),
  limit: z.object({ context: z.number().nonnegative(), output: z.number().nonnegative() }),
  cost: z
    .object({
      input: z.number().nonnegative(),
      output: z.number().nonnegative(),
      cache_read: z.number().nonnegative().optional(),
    })
    .optional(),
  release_date: z.string().optional(),
})

/** One trimmed models.dev model entry. */
export type ModelsDevModel = z.infer<typeof ModelsDevModel>

/** The trimmed catalog: mapped providers only, model id → entry. Small enough to cache. */
export const ModelsDevTable = z.record(z.string(), z.record(z.string(), ModelsDevModel))

/** The trimmed catalog, as `trimModelsDev` makes it and the cache stores it. */
export type ModelsDevTable = z.infer<typeof ModelsDevTable>

/**
 * The full models.dev JSON → only the providers engines map to, only the fields we read. A model
 * entry that does not fit the schema is skipped rather than failing the whole catalog.
 */
export function trimModelsDev(raw: unknown): ModelsDevTable {
  const table: ModelsDevTable = {}

  if (!isObject(raw)) return table

  for (const provider of MODELS_DEV_PROVIDERS) {
    const entry = raw[provider]
    const models = isObject(entry) ? entry["models"] : undefined

    if (!isObject(models)) continue

    const kept: Record<string, ModelsDevModel> = {}

    for (const [id, model] of Object.entries(models)) {
      const parsed = ModelsDevModel.safeParse(model)

      if (parsed.success) kept[id] = parsed.data
    }

    table[provider] = kept
  }

  return table
}

/** `gpt-6.1-sol[medium]` → `gpt-6.1-sol`: our effort suffix is not part of the model id. */
const EFFORT_SUFFIX = /\[[^\]]*\]$/

/** Codex may name a level after a slash: `gpt-6.1-sol/high`. */
const SLASH_EFFORT = /\/(none|minimal|low|medium|high|xhigh|max)$/

/** Dated snapshots: `claude-sonnet-4-5-20250929`, `gpt-4o-2024-11-20`. */
const DATE_SUFFIX = /-(\d{8}|\d{4}-\d{2}-\d{2})$/

/** OpenRouter variants: `vendor/model:free`, `vendor/model:thinking`. */
const VARIANT_SUFFIX = /:[a-z0-9-]+$/

/** Claude Code aliases: `sonnet`, `opus`, `haiku`, `fable`, `opusplan`. */
const CLAUDE_ALIAS = /^(sonnet|opus|haiku|fable)(plan)?$/

/** A matched entry, and whether its price may be shown as this model's. */
interface Match {
  model: ModelsDevModel
  /** False when the id only matched loosely (a variant or alias), so the price may differ. */
  priced: boolean
}

/** The newest model in a family (`claude-sonnet`), by release date. */
function newestOfFamily(
  models: Readonly<Record<string, ModelsDevModel>>,
  family: string,
): ModelsDevModel | undefined {
  return Object.values(models)
    .filter((model) => model.family === family || model.id.startsWith(`${family}-`))
    .toSorted(
      (a, b) =>
        (b.release_date ?? "").localeCompare(a.release_date ?? "") || a.id.length - b.id.length,
    )
    .at(0)
}

/**
 * Finds a model id in one provider's entries: exact first, then without a date suffix, then
 * without an OpenRouter variant, then (for Claude Code) as a family alias.
 */
function findModel(
  models: Readonly<Record<string, ModelsDevModel>>,
  id: string,
  aliases: boolean,
): Match | null {
  const exact = models[id]

  if (exact) return { model: exact, priced: true }

  const undated = models[id.replace(DATE_SUFFIX, "")]

  if (undated) return { model: undated, priced: true }

  const base = models[id.replace(VARIANT_SUFFIX, "")]

  if (base) return { model: base, priced: false }

  const alias = aliases ? CLAUDE_ALIAS.exec(id)?.[1] : undefined
  const newest = alias ? newestOfFamily(models, `claude-${alias}`) : undefined

  return newest ? { model: newest, priced: false } : null
}

/** The engine's billing for a matched model: the plan, the entry's own price, or unknown. */
function priceOf(source: FactSource, match: Match): ModelPrice {
  if (source.billing.kind === "plan") return { kind: "plan", plan: source.billing.plan }

  const cost = match.priced ? match.model.cost : undefined

  if (!cost) return { kind: "unknown" }

  const price: ModelPrice = { kind: "metered", inputPerM: cost.input, outputPerM: cost.output }

  if (!isUndefined(cost.cache_read)) price.cacheReadPerM = cost.cache_read

  return price
}

/** Effort levels from `reasoning_options`, when the model lists them. */
function effortsOf(model: ModelsDevModel): string[] | undefined {
  return model.reasoning_options?.find((option) => option.type === "effort")?.values
}

/**
 * Facts for `model` on `engineId`, or null when the engine has no models.dev source or the model
 * is not listed (then callers keep today's guesses). Capabilities and price both come from the
 * engine's own provider entry; plan engines get `{ kind: "plan" }` instead of a price.
 */
export function modelFacts(
  table: ModelsDevTable,
  engineId: string,
  model: string,
): ModelFacts | null {
  const source = FACT_SOURCES.get(engineId)
  const models = source ? table[source.provider] : undefined

  if (!source || !models) return null

  const id = model.replace(EFFORT_SUFFIX, "").replace(SLASH_EFFORT, "")
  const match = findModel(models, id, source.aliases ?? false)

  if (!match) return null

  const input = new Set(match.model.modalities?.input ?? ["text"])
  const efforts = effortsOf(match.model)

  const facts: ModelFacts = {
    context: match.model.limit.context,
    maxOutput: match.model.limit.output,
    input: {
      image: input.has("image"),
      pdf: input.has("pdf"),
      audio: input.has("audio"),
      video: input.has("video"),
    },
    toolCall: match.model.tool_call,
    reasoning: match.model.reasoning,
    price: priceOf(source, match),
  }

  if (efforts) facts.efforts = efforts

  return facts
}

/** A model list with each entry's facts attached where models.dev knows the model. */
export function withFacts(
  table: ModelsDevTable,
  engineId: string,
  models: readonly ModelInfo[],
): ModelInfo[] {
  return models.map((info) => {
    const facts = modelFacts(table, engineId, info.id)

    return facts ? { ...info, facts } : info
  })
}
