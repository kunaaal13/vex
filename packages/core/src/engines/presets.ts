import type { ApiKeyProvider, PresetProvider } from "@vex/core/vault/key-schema"

/**
 * Provider presets as data: where a key is sent, where its models are listed, and how. Every base
 * URL is pinned here and never read from a remote catalog, so a vendor catalog change cannot
 * redirect a stored key to another host. Adding a provider is one row.
 */

/** How the provider wants its key in the request header. */
export type PresetAuth = "bearer" | "x-api-key" | "x-goog-api-key" | "none"

/** Which response parser reads the provider's model list. */
export type PresetModelList =
  | "openai-chat"
  | "openai-any"
  | "openrouter"
  | "anthropic"
  | "google"
  | "opencode-go"
  | "opencode-zen"

/**
 * How a preset is sold: a metered key billed by use, or a coding plan's subscription that also
 * hands over an API key. A plan someone signs into instead of a key they paste is not a preset.
 */
export type PresetGroup = "api-key" | "coding-plan"

export interface ProviderPreset {
  /** The engine id and the vault key id: one provider, one row. */
  id: PresetProvider
  label: string
  vendor: string
  group: PresetGroup
  /** Pinned request root, the AI SDK's baseURL. */
  baseUrl: string
  /** GET `baseUrl + modelsPath` lists the models and, when the list needs a key, proves it. */
  modelsPath: string
  /** A catalog with its own request root on the provider's host. */
  modelsBaseUrl?: string
  /** The catalog answers without a key and cannot prove one. */
  publicModels?: true
  /** A GET that proves a key when the model list answers without one. */
  keyCheckPath?: string
  auth: PresetAuth
  models: PresetModelList
  /** The model a bot starts on when it switches to this provider; the picker lists the rest. */
  defaultModel: string
  /**
   * `endpoint`: this URL answered an unauthenticated request on 2026-11-18, so host and both paths
   * are real. It does not prove a chat completion. `documented`: from the provider's docs, never
   * called.
   */
  verified: "endpoint" | "documented"
  /** The server runs on this machine, so the address is loopback and no key is sent. */
  local?: true
}

export const PRESETS: readonly ProviderPreset[] = [
  {
    id: "anthropic",
    group: "api-key",
    label: "Anthropic",
    vendor: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    modelsPath: "/models?limit=100",
    auth: "x-api-key",
    models: "anthropic",
    defaultModel: "claude-sonnet-5-5",
    verified: "endpoint",
  },
  {
    id: "openai",
    group: "api-key",
    label: "OpenAI",
    vendor: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-chat",
    defaultModel: "gpt-5.5",
    verified: "endpoint",
  },
  {
    id: "google",
    group: "api-key",
    label: "Google AI",
    vendor: "Google AI",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    modelsPath: "/models?pageSize=1000",
    auth: "x-goog-api-key",
    models: "google",
    defaultModel: "gemini-2.5-flash",
    verified: "endpoint",
  },
  {
    id: "openrouter",
    group: "api-key",
    label: "OpenRouter",
    vendor: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    modelsPath: "/models",
    // /models is public, so only /key answers for a key.
    keyCheckPath: "/key",
    auth: "bearer",
    models: "openrouter",
    defaultModel: "openrouter/auto",
    verified: "endpoint",
  },
  {
    id: "groq",
    group: "api-key",
    label: "Groq",
    vendor: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "openai/gpt-oss-120b",
    verified: "endpoint",
  },
  {
    id: "xai",
    group: "api-key",
    label: "xAI",
    vendor: "xAI",
    baseUrl: "https://api.x.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "grok-4.7",
    verified: "endpoint",
  },
  {
    id: "deepseek",
    group: "api-key",
    label: "DeepSeek",
    vendor: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "deepseek-v4-pro",
    verified: "endpoint",
  },
  {
    id: "moonshot",
    group: "api-key",
    label: "Moonshot",
    vendor: "Moonshot",
    baseUrl: "https://api.moonshot.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "kimi-k3.1-pro",
    verified: "endpoint",
  },
  {
    id: "together",
    group: "api-key",
    label: "Together",
    vendor: "Together",
    baseUrl: "https://api.together.xyz/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash",
    verified: "endpoint",
  },
  {
    id: "fireworks",
    group: "api-key",
    label: "Fireworks",
    vendor: "Fireworks",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "accounts/fireworks/models/kimi-k3p1-pro",
    verified: "endpoint",
  },
  {
    id: "mistral",
    group: "api-key",
    label: "Mistral",
    vendor: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "mistral-large-latest",
    verified: "endpoint",
  },
  {
    id: "cerebras",
    group: "api-key",
    label: "Cerebras",
    vendor: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "gpt-oss-120b",
    verified: "endpoint",
  },
  {
    id: "ollama",
    group: "api-key",
    label: "Ollama",
    vendor: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    modelsPath: "/models",
    auth: "none",
    models: "openai-any",
    defaultModel: "llama3.2",
    verified: "documented",
    local: true,
  },
  {
    id: "lmstudio",
    group: "api-key",
    label: "LM Studio",
    vendor: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    modelsPath: "/models",
    auth: "none",
    models: "openai-any",
    defaultModel: "openai/gpt-oss-20b",
    verified: "documented",
    local: true,
  },
  {
    id: "baseten",
    group: "api-key",
    label: "Baseten",
    vendor: "Baseten",
    baseUrl: "https://inference.baseten.co/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash",
    verified: "endpoint",
  },
  {
    id: "meta",
    group: "api-key",
    label: "Meta Model API",
    vendor: "Meta",
    baseUrl: "https://api.meta.ai/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "muse-spark-1.3",
    verified: "endpoint",
  },
  {
    id: "nvidia",
    group: "api-key",
    label: "NVIDIA",
    vendor: "NVIDIA",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    // /models is public, and NVIDIA publishes no endpoint that answers for a key alone.
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "moonshotai/kimi-k3.1-pro",
    verified: "endpoint",
  },
  {
    id: "vercel-gateway",
    group: "api-key",
    label: "Vercel AI Gateway",
    vendor: "Vercel",
    baseUrl: "https://ai-gateway.vercel.sh/v1",
    modelsPath: "/models",
    // /models is public, so only /credits answers for a key.
    keyCheckPath: "/credits",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "moonshotai/kimi-k3.1-pro",
    verified: "endpoint",
  },
  {
    id: "kimi-code",
    group: "coding-plan",
    label: "Kimi Code",
    vendor: "Moonshot",
    baseUrl: "https://api.kimi.ai/coding/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "k3.1-pro",
    verified: "endpoint",
  },
  {
    id: "morph",
    group: "coding-plan",
    label: "Morph Ultra",
    vendor: "Morph",
    baseUrl: "https://api.morphllm.com/v1",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "auto",
    verified: "endpoint",
  },
  {
    id: "ollama-cloud",
    group: "coding-plan",
    label: "Ollama Cloud",
    vendor: "Ollama",
    baseUrl: "https://ollama.com/v1",
    modelsPath: "/models",
    // The hosted service, not the loopback `ollama` row above; its model list is public too.
    auth: "bearer",
    models: "openai-any",
    defaultModel: "kimi-k3.1-pro",
    verified: "endpoint",
  },
  {
    id: "opencode-go",
    group: "coding-plan",
    label: "OpenCode Go",
    vendor: "OpenCode",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    modelsBaseUrl: "https://opencode.ai/inference/go/v1",
    modelsPath: "/models",
    publicModels: true,
    auth: "bearer",
    models: "opencode-go",
    defaultModel: "qwen4-max",
    verified: "endpoint",
  },
  {
    id: "opencode-zen",
    group: "api-key",
    label: "OpenCode Zen",
    vendor: "OpenCode",
    baseUrl: "https://opencode.ai/inference/openai/v1",
    modelsBaseUrl: "https://opencode.ai/inference/v1",
    modelsPath: "/models",
    publicModels: true,
    auth: "bearer",
    models: "opencode-zen",
    defaultModel: "gpt-6.2-sol",
    verified: "documented",
  },
  {
    id: "zai",
    group: "coding-plan",
    label: "GLM Coding Plan",
    vendor: "Z.ai",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    modelsPath: "/models",
    auth: "bearer",
    models: "openai-any",
    defaultModel: "glm-5.3",
    verified: "endpoint",
  },
]

const BY_ID: ReadonlyMap<ApiKeyProvider, ProviderPreset> = new Map(
  PRESETS.map((preset) => [preset.id, preset]),
)

/** Public catalogs can be requested without opening the user's stored key. */
export function presetModelsArePublic(preset: ProviderPreset): boolean {
  return preset.publicModels === true || preset.keyCheckPath !== undefined || preset.auth === "none"
}

export function presetFor(provider: ApiKeyProvider | null): ProviderPreset | undefined {
  return provider === null ? undefined : BY_ID.get(provider)
}
