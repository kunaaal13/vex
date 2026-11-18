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
 * The Workers AI chat models a bot can run on: text generation, not a LoRA base (it needs an
 * adapter to answer), and marked `function_calling`. A turn here needs tools, and a model without
 * the flag does not decline politely: it answers with whatever its template leaves in the text.
 * `@cf/deepseek-ai/deepseek-r1-distill-qwen-32b` replied with ` thinking` markers wrapped round its
 * chain of thought and `@cf/qwen/qwq-32b` with 1,200 characters of raw reasoning, both with no
 * tool call, while `@cf/cloudflare/clef` and `clairic` are not chat models and reject the request.
 */
export function workersAiModels(raw: unknown): ModelInfo[] {
  return WorkersAiModels.parse(raw)
    .flatMap((model) =>
      model.task.name === "Text Generation" &&
      !model.name.endsWith("-lora") &&
      model.properties.some(
        (property) =>
          property.property_id === "function_calling" && String(property.value) === "true",
      )
        ? [{ id: model.name, label: model.name.replace(/^@cf\//, ""), toolCalling: true }]
        : [],
    )
    .toSorted(byLabel)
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
export function openAiModels(raw: unknown): ModelInfo[] {
  return OpenAiModels.parse(raw)
    .data.filter((model) => OPENAI_CHAT.test(model.id) && !OPENAI_NOT_CHAT.test(model.id))
    .toSorted((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((model) => ({ id: model.id, label: model.id, toolCalling: true }))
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
