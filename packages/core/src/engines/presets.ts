import type { ApiKeyProvider, PresetProvider } from "@vex/core/vault/key-schema"

/**
 * Provider presets as data: where a key is sent, where its models are listed, and how. Every base
 * URL is pinned here and never read from a remote catalog, so a vendor catalog change cannot
 * redirect a stored key to another host. Adding a provider is one row.
 */

/** How the provider wants its key in the request header. */
export type PresetAuth = "bearer" | "x-api-key" | "x-goog-api-key" | "none"

/** Which response parser reads the provider's model list. */
export type PresetModelList = "openai-chat" | "openai-any" | "openrouter" | "anthropic" | "google"

/**
 * `gateway`: the host is a Cloudflare AI Gateway provider, so the turn is routed through the
 * account's gateway. `direct`: the host is not one, so the Worker calls it itself, which is also
 * the only way a key reaches a URL the gateway does not know.
 */
export type PresetRoute = "gateway" | "direct"

export interface ProviderPreset {
  /** The engine id and the vault key id: one provider, one row. */
  id: PresetProvider
  label: string
  vendor: string
  /** Pinned request root, the AI SDK's baseURL. */
  baseUrl: string
  /** GET `baseUrl + modelsPath` lists the models and, when the list needs a key, proves it. */
  modelsPath: string
  /** A GET that proves a key when the model list answers without one. */
  keyCheckPath?: string
  auth: PresetAuth
  models: PresetModelList
  route: PresetRoute
  /** The model a bot starts on when it switches to this provider; the picker lists the rest. */
  defaultModel: string
  /**
   * `endpoint`: this URL answered a live request on 2026-11-18, so host and path are real. It does
   * not prove a chat completion. `documented`: taken from the provider's docs, never called.
   */
  verified: "endpoint" | "documented"
  /** The server runs on this machine, so the address is loopback and no key is sent. */
  local?: true
}

export const PRESETS: readonly ProviderPreset[] = [
  {
    id: "anthropic",
    label: "Anthropic",
    vendor: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    modelsPath: "/models?limit=100",
    auth: "x-api-key",
    models: "anthropic",
    route: "gateway",
    defaultModel: "claude-sonnet-5-5",
    verified: "endpoint",
  },
  {
    id: "openai",
    label: "OpenAI",
    vendor: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-chat",
    route: "gateway",
    defaultModel: "gpt-5.5",
    verified: "endpoint",
  },
  {
    id: "google",
    label: "Google AI",
    vendor: "Google AI",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    modelsPath: "/models?pageSize=1000",
    auth: "x-goog-api-key",
    models: "google",
    route: "gateway",
    defaultModel: "gemini-2.5-flash",
    verified: "endpoint",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    vendor: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    modelsPath: "/models",
    // /models is public, so only /key answers for a key.
    keyCheckPath: "/key",
    auth: "bearer",
    models: "openrouter",
    route: "gateway",
    defaultModel: "openrouter/auto",
    verified: "endpoint",
  },
  {
    id: "groq",
    label: "Groq",
    vendor: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "gateway",
    defaultModel: "openai/gpt-oss-120b",
    verified: "endpoint",
  },
  {
    id: "xai",
    label: "xAI",
    vendor: "xAI",
    baseUrl: "https://api.x.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "gateway",
    defaultModel: "grok-4.7",
    verified: "endpoint",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    vendor: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "gateway",
    defaultModel: "deepseek-v4-pro",
    verified: "endpoint",
  },
  {
    id: "moonshot",
    label: "Moonshot",
    vendor: "Moonshot",
    baseUrl: "https://api.moonshot.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "direct",
    defaultModel: "kimi-k3.1-pro",
    verified: "endpoint",
  },
  {
    id: "together",
    label: "Together",
    vendor: "Together",
    baseUrl: "https://api.together.xyz/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "direct",
    defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash",
    verified: "endpoint",
  },
  {
    id: "fireworks",
    label: "Fireworks",
    vendor: "Fireworks",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "direct",
    defaultModel: "accounts/fireworks/models/kimi-k3p1-pro",
    verified: "endpoint",
  },
  {
    id: "mistral",
    label: "Mistral",
    vendor: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "gateway",
    defaultModel: "mistral-large-latest",
    verified: "endpoint",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    vendor: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    route: "gateway",
    defaultModel: "gpt-oss-120b",
    verified: "endpoint",
  },
  {
    id: "ollama",
    label: "Ollama",
    vendor: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    modelsPath: "/models",
    auth: "none",
    models: "openai-any",
    route: "direct",
    defaultModel: "llama3.2",
    verified: "documented",
    local: true,
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    vendor: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    modelsPath: "/models",
    auth: "none",
    models: "openai-any",
    route: "direct",
    defaultModel: "openai/gpt-oss-20b",
    verified: "documented",
    local: true,
  },
]

const BY_ID: ReadonlyMap<ApiKeyProvider, ProviderPreset> = new Map(
  PRESETS.map((preset) => [preset.id, preset]),
)

export function presetFor(provider: ApiKeyProvider | null): ProviderPreset | undefined {
  return provider === null ? undefined : BY_ID.get(provider)
}

/** Whether a preset's engine needs a key before it can send a turn (a loopback server does not). */
export function presetNeedsKey(provider: ApiKeyProvider | null): boolean {
  const preset = presetFor(provider)

  return preset ? preset.auth !== "none" : true
}
