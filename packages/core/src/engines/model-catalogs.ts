import type { ModelInfo } from "@vex/core/engines/models-schema"
import { z } from "zod"

/** Pure parsers: each provider's "list models" response → the chat models a bot can use. */

const byLabel = (a: ModelInfo, b: ModelInfo) => a.label.localeCompare(b.label)

const WorkersAiModels = z.array(
  z.object({
    name: z.string(),
    task: z.object({ name: z.string() }),
    properties: z.array(z.object({ property_id: z.string(), value: z.unknown() })).default([]),
  }),
)

/**
 * The catalog's `function_calling` flag: `true` when it says so, `false` when it says otherwise,
 * and undefined for a value this code does not recognize, which is no evidence either way.
 */
function callsTools(value: unknown): boolean | undefined {
  if (value === true || value === "true") return true

  if (value === false || value === "false") return false

  return undefined
}

/** A model's tool-calling flag: its own recognized value, or false when it has metadata but none. */
function toolCallingFlag(properties: readonly { property_id: string; value: unknown }[]) {
  const flag = properties.find((property) => property.property_id === "function_calling")

  if (flag) return callsTools(flag.value)

  return properties.length === 0 ? undefined : false
}

/**
 * Workers AI text-generation models, without LoRA bases (they need an adapter to answer), each
 * with the catalog's function-calling flag. The flag is what tells a model a bot can run a turn on
 * from one it cannot: without tools, `@cf/deepseek-ai/deepseek-r1-distill-qwen-32b` answers with
 * ` thinking` markers wrapped round its chain of thought and `@cf/qwen/qwq-32b` with raw reasoning,
 * both with no tool call, while `@cf/cloudflare/clef` and `clairic` are not chat models at all.
 */
export function workersAiModels(raw: unknown): ModelInfo[] {
  return WorkersAiModels.parse(raw)
    .flatMap((model) =>
      model.task.name === "Text Generation" && !model.name.endsWith("-lora")
        ? [
            {
              id: model.name,
              label: model.name.replace(/^@cf\//, ""),
              // A model with metadata and no function-calling flag does not call tools. An entry
              // with no metadata at all says nothing either way, and locking a bot out over a
              // trimmed catalog row would be worse than running the turn.
              ...(toolCallingFlag(model.properties) === undefined
                ? {}
                : { toolCalling: toolCallingFlag(model.properties) }),
            },
          ]
        : [],
    )
    .toSorted(byLabel)
}

/**
 * What the picker offers for Workers AI. The stored list keeps every model with its flag, so a
 * stored row can still answer whether one model runs (the turn gate reads it), and only models
 * that were seen calling tools are offered. Pure.
 */
export function toolCallingModels(models: readonly ModelInfo[]): ModelInfo[] {
  return models.filter((model) => model.toolCalling === true)
}

const AnthropicModels = z.object({
  data: z.array(z.object({ id: z.string(), display_name: z.string().optional() })),
})

export function anthropicModels(raw: unknown): ModelInfo[] {
  return AnthropicModels.parse(raw).data.map((model) => ({
    id: model.id,
    label: model.display_name ?? model.id,
    toolCalling: true,
  }))
}

const OpenAiModels = z.object({
  data: z.array(z.object({ id: z.string(), created: z.number().optional() })),
})

const OPENAI_CHAT = /^(gpt-|chatgpt-|o\d)/
const OPENAI_NOT_CHAT = /(audio|realtime|tts|transcribe|search|image|embedding|moderation|instruct)/

/** OpenAI lists every model it has; keep the chat ones, newest first. */
export function openAiChatModels(raw: unknown): ModelInfo[] {
  return OpenAiModels.parse(raw)
    .data.filter((model) => OPENAI_CHAT.test(model.id) && !OPENAI_NOT_CHAT.test(model.id))
    .toSorted((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((model) => ({ id: model.id, label: model.id, toolCalling: true }))
}

/** An OpenAI-compatible server's own naming, unfiltered: these vendors say what is a chat model. */
export function openAiListedModels(raw: unknown): ModelInfo[] {
  return OpenAiModels.parse(raw).data.map((model) => ({ id: model.id, label: model.id }))
}

const OpenCodeModels = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1).max(200),
      name: z.string().optional(),
      type: z.string(),
      capabilities: z.object({ tools: z.object({ supported: z.boolean() }).optional() }).optional(),
      cost: z
        .object({
          text: z
            .object({
              input: z.object({ price: z.number() }),
              output: z.object({ price: z.number() }),
            })
            .optional(),
        })
        .optional(),
    }),
  ),
})

/** OpenCode Console chat models with tool support. Zen's free chat tier requires its own client. */
export function openCodeModels(raw: unknown, paidOnly: boolean): ModelInfo[] {
  return OpenCodeModels.parse(raw)
    .data.flatMap((model) => {
      if (model.type !== "chat" || model.capabilities?.tools?.supported !== true) return []

      const pricing = model.cost?.text
      const paid = (pricing?.input.price ?? 0) > 0 || (pricing?.output.price ?? 0) > 0

      if (paidOnly && !paid) return []

      return [{ id: model.id, label: model.name ?? model.id, toolCalling: true }]
    })
    .toSorted(byLabel)
}

const GoogleModels = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      displayName: z.string().optional(),
      supportedGenerationMethods: z.array(z.string()).default([]),
    }),
  ),
})

/** Gemini models that can `generateContent`; ids lose their `models/` prefix. */
export function googleModels(raw: unknown): ModelInfo[] {
  return GoogleModels.parse(raw).models.flatMap((model) => {
    if (
      !model.supportedGenerationMethods.includes("generateContent") ||
      !model.name.includes("gemini")
    )
      return []

    const id = model.name.replace(/^models\//, "")

    return [{ id, label: model.displayName ?? id, toolCalling: true }]
  })
}

const OpenRouterModels = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      supported_parameters: z.array(z.string()).optional(),
    }),
  ),
})

export function openRouterModels(raw: unknown): ModelInfo[] {
  const models = OpenRouterModels.parse(raw).data.map((model) => {
    const info: ModelInfo = { id: model.id, label: model.name ?? model.id }

    if (model.supported_parameters) info.toolCalling = model.supported_parameters.includes("tools")

    return info
  })

  return [{ id: "openrouter/auto", label: "Auto (OpenRouter picks)" }, ...models.toSorted(byLabel)]
}
