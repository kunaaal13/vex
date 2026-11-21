import { createAnthropic } from "@ai-sdk/anthropic"
import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { createOpenAI } from "@ai-sdk/openai"
import type { LanguageModelV4 } from "@ai-sdk/provider"
import { CUSTOM_ENGINE_ID, type EngineProfile } from "@vex/core/engines/catalog"
import { parseCustomBaseUrl } from "@vex/core/engines/custom-provider"
import { splitEffort } from "@vex/core/engines/effort"
import type { EngineRequest } from "@vex/core/engines/engine"
import { presetFor } from "@vex/core/engines/presets"
import type { PresetProvider } from "@vex/core/vault/key-schema"
import { type CloudflareLanguageModelId, createAI } from "agents/models/ai-sdk"

import type { EngineDeps } from "./engine-deps"

/** A loopback server ignores its key, but the OpenAI provider refuses an empty one. */
const NO_KEY = "local"

/**
 * A fetch that refuses a redirect, so a key is sent to the pinned URL and nowhere else. Every
 * vendor model is built with it. Copying the global's own fields (Bun's `preconnect`) keeps it a
 * full `typeof fetch` in every runtime; the provider only ever calls it as a request.
 */
const noRedirect: typeof fetch = Object.assign(
  (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    fetch(input, { ...init, redirect: "manual", cache: "no-store" }),
  fetch,
)

/** The vendor's own SDK model, at the preset's pinned URL. */
function vendorModel(
  provider: PresetProvider,
  baseUrl: string,
  apiKey: string,
  model: string,
  sessionId?: string,
): LanguageModelV4 {
  const key = apiKey || NO_KEY

  if (provider === "anthropic")
    return createAnthropic({ apiKey: key, baseURL: baseUrl, fetch: noRedirect })(model)

  if (provider === "google")
    return createGoogleGenerativeAI({ apiKey: key, baseURL: baseUrl, fetch: noRedirect })(model)

  const settings: Parameters<typeof createOpenAI>[0] = {
    apiKey: key,
    baseURL: baseUrl,
    fetch: noRedirect,
  }

  if (provider === "opencode-go" || provider === "opencode-zen") {
    settings.headers = {
      "user-agent": "Vex",
      "x-opencode-session": sessionId ?? crypto.randomUUID(),
    }
  }

  const openai = createOpenAI(settings)

  // OpenAI's own models keep its Responses API; every compatible vendor speaks chat completions.
  return provider === "openai" ? openai(model) : openai.chat(model)
}

/**
 * The AI SDK language model for a turn. Workers AI runs on the account binding; every key-bearing
 * engine is called directly at its pinned URL, with the user's own key, and redirects refused.
 */
export function languageModelFor(profile: EngineProfile, deps: EngineDeps, request: EngineRequest) {
  return modelFor(profile, deps, request)
}

/** Sends the user's token to the Cloudflare REST API for their account and gateway. */
function cloudflareGatewayModel(request: ModelChoice): LanguageModelV4 {
  const { baseUrl, apiKey, cloudflareGatewayId } = request
  const model = request.model === "default" ? request.defaultModel : request.model

  if (!baseUrl || !apiKey || !cloudflareGatewayId || !model)
    throw new Error("Set up Cloudflare AI Gateway in Settings")

  if (
    !/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1$/i.test(baseUrl)
  )
    throw new Error("Check your Cloudflare account ID in Settings")

  return createOpenAI({
    apiKey,
    baseURL: baseUrl,
    headers: { "cf-aig-gateway-id": cloudflareGatewayId },
    fetch: noRedirect,
  }).chat(model)
}

/** Which model to call and with whose key: the part of a request `modelFor` needs. */
export interface ModelChoice {
  model: string
  apiKey?: string
  /** The custom endpoint's URL, stored beside its key. */
  baseUrl?: string
  metadata?: Record<string, string>
  sessionId?: string | undefined
  defaultModel?: string
  cloudflareGatewayId?: string
}

/**
 * Narrows a stored model id to the Workers AI id type. Ids are user data, so any non-empty one is
 * passed on; the gateway rejects an unknown model with a readable error.
 */
const isWorkersModelId = (model: string): model is CloudflareLanguageModelId => model.length > 0

/** The AI SDK model for one call (a turn or a one-off like a chat title). */
export function modelFor(profile: EngineProfile, deps: EngineDeps, request: ModelChoice) {
  if (profile.keyProvider === null) {
    const { model } = splitEffort(request.model)

    if (!isWorkersModelId(model)) throw new Error("Choose a Workers AI model for this bot")

    const settings: Parameters<typeof createAI>[0] = { binding: deps.ai }

    if (deps.gatewayId) settings.id = deps.gatewayId

    return createAI(settings)(model, request.metadata ? { metadata: request.metadata } : {})
  }

  if (profile.keyProvider === CUSTOM_ENGINE_ID) {
    // The provider's own id, verbatim: a custom endpoint has no effort levels to split off.
    if (!request.baseUrl || !request.apiKey || !request.model)
      throw new Error("Set up your custom endpoint in Settings")

    const endpoint = parseCustomBaseUrl(request.baseUrl)

    if (!endpoint.ok) throw new Error(endpoint.message)

    return createOpenAI({
      apiKey: request.apiKey,
      baseURL: endpoint.value,
      fetch: noRedirect,
    }).chat(request.model)
  }

  if (profile.keyProvider === "cloudflare-gateway") return cloudflareGatewayModel(request)

  const { model } = splitEffort(request.model)
  const preset = presetFor(profile.keyProvider)

  if (!preset) throw new Error(`${profile.vendor} runs in the sandbox, not through AI SDK`)

  if (!request.apiKey && preset.auth !== "none")
    throw new Error(`Add your ${profile.vendor} key in Settings to use this engine`)

  // Straight to the pinned URL: one hop, so the redirect refusal above is the only policy applied
  // to the request and no gateway sits between the key and the host it belongs to.
  return vendorModel(preset.id, preset.baseUrl, request.apiKey ?? "", model, request.sessionId)
}
