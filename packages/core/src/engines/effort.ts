import type { JSONObject } from "@ai-sdk/provider"
import type { EngineKeyProvider } from "@vex/core/engines/catalog"

/**
 * Reasoning effort for API engines. A bot's model may carry a level the picker added
 * (`gpt-6.1-sol[high]`, the same convention the CLIs use); each provider takes it as its own
 * option. Levels a provider does not know are left out, so the model's default applies. Pure.
 */

/** `model[level]` → the model and its level; a plain id has no level. */
export function splitEffort(model: string): { model: string; effort: string | null } {
  const match = /^(.+)\[([^\]]+)\]$/.exec(model)

  return match?.[1] && match[2] ? { model: match[1], effort: match[2] } : { model, effort: null }
}

/** The levels each provider's option accepts. */
const LEVELS: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries({
    openai: ["none", "minimal", "low", "medium", "high", "xhigh"],
    anthropic: ["low", "medium", "high", "xhigh", "max"],
    google: ["minimal", "low", "medium", "high"],
  } satisfies Record<string, readonly string[]>),
)

/** The AI SDK `providerOptions` that ask `provider` for `effort`, or undefined for none. */
export function effortOptions(
  provider: EngineKeyProvider | null,
  effort: string | null,
): Record<string, JSONObject> | undefined {
  if (!effort || !provider) return undefined

  // OpenRouter is called through the OpenAI provider, so it takes OpenAI's option.
  const vendor = provider === "openrouter" ? "openai" : provider

  if (!LEVELS.get(vendor)?.includes(effort)) return undefined

  if (vendor === "openai") return { openai: { reasoningEffort: effort } }

  if (vendor === "anthropic") return { anthropic: { effort } }

  if (vendor === "google") return { google: { thinkingConfig: { thinkingLevel: effort } } }

  return undefined
}
