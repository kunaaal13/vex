import { createAnthropic } from "@ai-sdk/anthropic"
import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { createOpenAI } from "@ai-sdk/openai"
import type { LanguageModelV4 } from "@ai-sdk/provider"
import { CUSTOM_ENGINE_ID, type EngineProfile } from "@vex/core/engines/catalog"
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
 * vendor model is built with it. The cast is for Bun's `typeof fetch`, which also carries
 * `preconnect`; the provider only ever calls it as a request.
 */
const noRedirect = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
  fetch(input, { ...init, redirect: "error" })) as typeof fetch

/** The vendor's own SDK model, at the preset's pinned URL. */
function vendorModel(
  provider: PresetProvider,
  baseUrl: string,
  apiKey: string,
  model: string,
): LanguageModelV4 {
  const key = apiKey || NO_KEY

  if (provider === "anthropic")
    return createAnthropic({ apiKey: key, baseURL: baseUrl, fetch: noRedirect })(model)

  if (provider === "google")
    return createGoogleGenerativeAI({ apiKey: key, baseURL: baseUrl, fetch: noRedirect })(model)

  const openai = createOpenAI({ apiKey: key, baseURL: baseUrl, fetch: noRedirect })

  // OpenAI's own models keep its Responses API; every compatible vendor speaks chat completions.
  return provider === "openai" ? openai(model) : openai.chat(model)
}

/**
 * The AI SDK language model for a turn. Presets are built with the user's own key at their pinned
 * URL and forward it (`vendorKey: "request"`), so the gateway never pays for them; a preset whose
 * host the gateway does not know skips it. The custom endpoint goes straight to its pinned URL,
 * with no gateway between the key and that host.
 */
export function languageModelFor(profile: EngineProfile, deps: EngineDeps, request: EngineRequest) {
  return modelFor(profile, deps, request)
}

/** Which model to call and with whose key: the part of a request `modelFor` needs. */
export interface ModelChoice {
  model: string
  apiKey?: string
  /** The custom endpoint's URL, stored beside its key. */
  baseUrl?: string
  metadata?: Record<string, string>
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

  const { model } = splitEffort(request.model)

  if (profile.keyProvider === CUSTOM_ENGINE_ID) {
    if (!request.baseUrl || !request.apiKey || !model)
      throw new Error("Set up your custom endpoint in Settings")

    return createOpenAI({
      apiKey: request.apiKey,
      baseURL: request.baseUrl,
      fetch: noRedirect,
    }).chat(model)
  }

  const preset = presetFor(profile.keyProvider)

  if (!preset) throw new Error(`${profile.vendor} runs in the sandbox, not through AI SDK`)

  if (!request.apiKey && preset.auth !== "none")
    throw new Error(`Add your ${profile.vendor} key in Settings to use this engine`)

  const vendor = vendorModel(preset.id, preset.baseUrl, request.apiKey ?? "", model)

  // A host AI Gateway does not know is called by the Worker itself, with the key going straight there.
  if (preset.route === "direct") return vendor

  const settings: Parameters<typeof createAI>[0] = { binding: deps.ai }

  if (deps.gatewayId) settings.id = deps.gatewayId

  return createAI(settings)(vendor, { ...request.metadata, vendorKey: "request" })
}
