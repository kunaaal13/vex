import type { ModelInfo } from "@kriyabot/protocol/hub-socket"

import type { EngineProfile } from "./catalog"
import {
  anthropicModels,
  googleModels,
  openAiModels,
  openRouterModels,
  workersAiModels,
} from "./model-catalogs"

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })

  if (!response.ok) {
    throw new Error(
      response.status === 401 || response.status === 403
        ? "The provider rejected this API key"
        : `The provider answered ${response.status} when listing models`,
    )
  }

  return response.json()
}

type VendorLister = (apiKey: string) => Promise<ModelInfo[]>

/** Claude Code takes model aliases (ANTHROPIC_MODEL) that follow the newest model of each tier. */
const CLAUDE_CODE_MODELS: ModelInfo[] = [
  { id: "default", label: "Default (your plan's choice)", toolCalling: true },
  { id: "opus", label: "Opus (latest)", toolCalling: true },
  { id: "sonnet", label: "Sonnet (latest)", toolCalling: true },
  { id: "haiku", label: "Haiku (latest)", toolCalling: true },
]

/** How each key-holding vendor lists its models. Data: add a vendor by adding a row. */
const VENDOR_LISTERS: Record<"anthropic" | "openai" | "google", VendorLister> = {
  anthropic: async (apiKey) =>
    anthropicModels(
      await getJson("https://api.anthropic.com/v1/models?limit=100", {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      }),
    ),
  openai: async (apiKey) =>
    openAiModels(
      await getJson("https://api.openai.com/v1/models", { Authorization: `Bearer ${apiKey}` }),
    ),
  google: async (apiKey) =>
    googleModels(
      await getJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
        "x-goog-api-key": apiKey,
      }),
    ),
}

/**
 * The models an engine offers right now, asked of the provider itself. Vendor lists use the
 * user's key (OpenRouter's is public). Throws with a readable message when the key is missing
 * or rejected.
 */
export async function listModels(
  profile: EngineProfile,
  deps: { ai: Ai },
  apiKey: string | null,
): Promise<ModelInfo[]> {
  if (profile.keyProvider === null) {
    return workersAiModels(await deps.ai.models({ task: "Text Generation", per_page: 200 }))
  }

  if (profile.keyProvider === "claude-code") return CLAUDE_CODE_MODELS

  if (profile.keyProvider === "codex-auth")
    return [{ id: "default", label: "Default (Codex picks)", toolCalling: true }]

  if (profile.keyProvider === "openrouter") {
    return openRouterModels(await getJson("https://openrouter.ai/api/v1/models"))
  }

  if (!apiKey) throw new Error(`Add your ${profile.vendor} key in Settings to see its models`)

  return VENDOR_LISTERS[profile.keyProvider](apiKey)
}
