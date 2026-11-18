import type { EngineProfile } from "@vex/core/engines/catalog"
import { parseCustomBaseUrl } from "@vex/core/engines/custom-provider"
import {
  anthropicModels,
  googleModels,
  openAiChatModels,
  openAiListedModels,
  openCodeModels,
  openRouterModels,
  workersAiModels,
} from "@vex/core/engines/model-catalogs"
import type { ModelInfo } from "@vex/core/engines/models-schema"
import { presetFor, presetModelsArePublic, type ProviderPreset } from "@vex/core/engines/presets"
import type { ApiKeyProvider } from "@vex/core/vault/key-schema"
import { secretVariants } from "@vex/core/vault/redact"

/** Most ids one custom endpoint may contribute, and the longest id kept. */
const CUSTOM_MODELS_MAX = 200
const CUSTOM_MODEL_ID_CHARS = 200
const CUSTOM_CATALOG_MAX_BYTES = 512 * 1024

/** Bounds an untrusted model list before interpreting it as JSON. */
async function readCustomCatalog(response: Response): Promise<string> {
  if (!response.body) return ""

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ""

  try {
    for (;;) {
      const { done, value } = await reader.read()

      if (done) return text + decoder.decode()

      bytes += value.byteLength

      if (bytes > CUSTOM_CATALOG_MAX_BYTES) {
        await reader.cancel()

        throw new Error("The endpoint returned too many model catalog bytes")
      }

      text += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

/** GETs a provider's JSON and hands it to `parse`; throws a readable error on a refused key. */
async function getJson<T>(
  url: string,
  parse: (raw: unknown) => T,
  headers: Record<string, string> = {},
  custom = false,
): Promise<T> {
  // No redirects: the key goes to the preset's own URL or nowhere.
  const response = await fetch(url, {
    headers,
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  })

  if (!response.ok) {
    throw new Error(
      response.status === 401 || response.status === 403
        ? "The provider rejected this API key"
        : `The provider answered ${response.status} when listing models`,
    )
  }

  if (custom) return parse(JSON.parse(await readCustomCatalog(response)))

  return parse(await response.json())
}

/** The preset's own header for its key; an empty key sends none. */
function authHeaders(preset: ProviderPreset, apiKey: string | null): Record<string, string> {
  if (!apiKey || preset.auth === "none") return {}

  if (preset.auth === "x-api-key") return { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }

  if (preset.auth === "x-goog-api-key") return { "x-goog-api-key": apiKey }

  return { Authorization: `Bearer ${apiKey}` }
}

const PARSERS = {
  anthropic: anthropicModels,
  google: googleModels,
  openrouter: openRouterModels,
  "openai-chat": openAiChatModels,
  "openai-any": openAiListedModels,
  "opencode-go": (raw: unknown) => openCodeModels(raw, false),
  "opencode-zen": (raw: unknown) => openCodeModels(raw, true),
}

/**
 * The models an engine offers right now, asked of its preset's pinned URL. A key is sent when the
 * preset takes one, so a successful list is also the proof that the key works. Throws with a
 * readable message when the key is missing or refused.
 */
export async function listModels(
  profile: EngineProfile,
  deps: { ai: Ai },
  apiKey: string | null,
  baseUrl?: string,
): Promise<ModelInfo[]> {
  if (profile.keyProvider === null) {
    return workersAiModels(await deps.ai.models({ task: "Text Generation", per_page: 200 }))
  }

  if (profile.keyProvider === "codex-auth" || profile.keyProvider === "claude-auth")
    return [{ id: "default", label: `Default (${profile.vendor} picks)`, toolCalling: true }]

  // The custom endpoint lists its own models; its stored key and URL are all it needs.
  if (profile.keyProvider === "custom") {
    if (!baseUrl || !apiKey)
      throw new Error("Set up your custom endpoint in Settings to see its models")

    const endpoint = parseCustomBaseUrl(baseUrl)

    if (!endpoint.ok) throw new Error(endpoint.message)

    const listed = await getJson(
      `${endpoint.value}/models`,
      openAiListedModels,
      { Authorization: `Bearer ${apiKey}` },
      true,
    )
    const secrets = secretVariants(apiKey)

    return listed
      .filter(
        (model) =>
          model.id.length <= CUSTOM_MODEL_ID_CHARS &&
          !secrets.some((secret) => model.id.includes(secret)),
      )
      .slice(0, CUSTOM_MODELS_MAX)
  }

  const preset = presetFor(profile.keyProvider)

  if (!preset) throw new Error(`${profile.vendor} does not list models here`)

  // A preset with a separate key-check path has a public model list, so listing needs no key.
  const publicList = presetModelsArePublic(preset)

  if (!publicList && preset.auth !== "none" && !apiKey)
    throw new Error(`Add your ${profile.vendor} key in Settings to see its models`)

  return getJson(
    `${preset.modelsBaseUrl ?? preset.baseUrl}${preset.modelsPath}`,
    PARSERS[preset.models],
    // A public list stays anonymous: discovery should not depend on a stored credential.
    publicList ? {} : authHeaders(preset, apiKey),
  )
}

/**
 * Proves a key at the preset's own path: its key check when the model list is public, else the
 * list itself. Returns null when the key works (or the provider cannot be asked), or the message
 * to show when the provider answered and refused it.
 */
export async function checkKey(provider: ApiKeyProvider, apiKey: string): Promise<string | null> {
  const preset = presetFor(provider)

  if (!preset || preset.auth === "none" || (preset.publicModels && !preset.keyCheckPath))
    return null

  try {
    const response = await fetch(`${preset.baseUrl}${preset.keyCheckPath ?? preset.modelsPath}`, {
      headers: authHeaders(preset, apiKey),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })

    if (response.ok) return null

    // Dedicated Token Pass keys are scoped to featured models. A balance read cannot prove them.
    if (provider === "vercel-gateway") return null

    // 401 is the provider rejecting the credential itself. A 403 can mean the key is fine but may
    // not list models, and a 5xx or a rate limit says nothing, so only a 401 refuses the save.
    return response.status === 401 ? `${preset.label} rejected this key` : null
  } catch {
    return null
  }
}

/**
 * Proves a custom endpoint's key at that endpoint only: GET `<baseUrl>/models`. The key is sent to
 * no other host, which is why this never falls back to a preset's path.
 */
export async function checkCustomKey(baseUrl: string, apiKey: string): Promise<string | null> {
  const endpoint = parseCustomBaseUrl(baseUrl)

  if (!endpoint.ok) return endpoint.message

  try {
    const response = await fetch(`${endpoint.value}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })

    if (response.ok) return null

    // Only a 401 rejects the key: a 403 may be a scoped key that cannot list models.
    return response.status === 401 ? "The endpoint rejected this key" : null
  } catch {
    return null
  }
}
