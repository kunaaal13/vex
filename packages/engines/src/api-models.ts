import { createAnthropic } from "@ai-sdk/anthropic"
import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { createOpenAI } from "@ai-sdk/openai"
import type { LanguageModelV4 } from "@ai-sdk/provider"
import type { EngineProfile } from "@vex/core/engines/catalog"
import { splitEffort } from "@vex/core/engines/effort"
import type { EngineRequest } from "@vex/core/engines/engine"
import type { ApiKeyProvider } from "@vex/core/protocol/hub-socket"
import { type CloudflareLanguageModelId, createAI } from "agents/models/ai-sdk"

import type { EngineDeps } from "./engine-deps"

/** Each provider's own AI SDK model, built with the user's key. Data: add a provider by adding a row. */
const VENDOR_MODELS: Record<
  Exclude<ApiKeyProvider, "codex-auth" | "claude-auth" | "typesafe">,
  (apiKey: string, model: string) => LanguageModelV4
> = {
  anthropic: (apiKey, model) => createAnthropic({ apiKey })(model),
  openai: (apiKey, model) => createOpenAI({ apiKey })(model),
  google: (apiKey, model) => createGoogleGenerativeAI({ apiKey })(model),
  openrouter: (apiKey, model) =>
    createOpenAI({ apiKey, baseURL: "https://openrouter.ai/api/v1" }).chat(model),
}

/**
 * The AI SDK language model for a turn, always routed through AI Gateway. Workers AI models use
 * the account binding; vendor models are built with the user's own key and forward it
 * (`vendorKey: "request"`), so the gateway never pays for them.
 */
export function languageModelFor(profile: EngineProfile, deps: EngineDeps, request: EngineRequest) {
  return modelFor(profile, deps, request)
}

/** Which model to call and with whose key: the part of a request `modelFor` needs. */
export interface ModelChoice {
  model: string
  apiKey?: string
  metadata?: Record<string, string>
}

/**
 * Narrows a stored model id to the Workers AI id type. Ids are user data, so any non-empty one is
 * passed on; the gateway rejects an unknown model with a readable error.
 */
const isWorkersModelId = (model: string): model is CloudflareLanguageModelId => model.length > 0

/** The AI SDK model for one call (a turn or a one-off like a chat title). */
export function modelFor(profile: EngineProfile, deps: EngineDeps, request: ModelChoice) {
  const settings: Parameters<typeof createAI>[0] = { binding: deps.ai }

  if (deps.gatewayId) settings.id = deps.gatewayId

  const ai = createAI(settings)
  const metadata = request.metadata ? { metadata: request.metadata } : {}

  if (profile.keyProvider === null) {
    const { model } = splitEffort(request.model)

    if (!isWorkersModelId(model)) throw new Error("Choose a Workers AI model for this bot")

    return ai(model, metadata)
  }

  if (!request.apiKey)
    throw new Error(`Add your ${profile.vendor} key in Settings to use this engine`)

  const provider: string = profile.keyProvider

  if (
    profile.keyProvider === "codex-auth" ||
    profile.keyProvider === "claude-auth" ||
    provider === "typesafe"
  ) {
    throw new Error(`${profile.vendor} runs in the sandbox, not through AI SDK`)
  }

  // The effort level is the turn's provider option (`effort`), not part of the model id.
  const model = VENDOR_MODELS[profile.keyProvider](request.apiKey, splitEffort(request.model).model)

  return ai(model, { ...metadata, vendorKey: "request" })
}
