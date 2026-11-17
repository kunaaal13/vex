import type { EngineProfile } from "@vex/core/engines/catalog"
import {
  anthropicModels,
  googleModels,
  openAiModels,
  openRouterModels,
  workersAiModels,
} from "@vex/core/engines/model-catalogs"
import type { ModelInfo } from "@vex/core/engines/models-schema"

/** GETs a provider's JSON and hands it to `parse`; throws a readable error on a refused key. */
async function getJson<T>(
  url: string,
  parse: (raw: unknown) => T,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })

  if (!response.ok) {
    throw new Error(
      response.status === 401 || response.status === 403
        ? "The provider rejected this API key"
        : `The provider answered ${response.status} when listing models`,
    )
  }

  return parse(await response.json())
}

type VendorLister = (apiKey: string) => Promise<ModelInfo[]>

/** How each key-holding vendor lists its models. Data: add a vendor by adding a row. */
const VENDOR_LISTERS: Record<"anthropic" | "openai" | "google", VendorLister> = {
  anthropic: (apiKey) =>
    getJson("https://api.anthropic.com/v1/models?limit=100", anthropicModels, {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    }),
  openai: (apiKey) =>
    getJson("https://api.openai.com/v1/models", openAiModels, {
      Authorization: `Bearer ${apiKey}`,
    }),
  google: (apiKey) =>
    getJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", googleModels, {
      "x-goog-api-key": apiKey,
    }),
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

  if (profile.keyProvider === "codex-auth" || profile.keyProvider === "claude-auth")
    return [{ id: "default", label: `Default (${profile.vendor} picks)`, toolCalling: true }]

  if (profile.keyProvider === "openrouter") {
    return getJson("https://openrouter.ai/api/v1/models", openRouterModels)
  }

  if (!apiKey) throw new Error(`Add your ${profile.vendor} key in Settings to see its models`)

  return VENDOR_LISTERS[profile.keyProvider](apiKey)
}
