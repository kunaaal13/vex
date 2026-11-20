import { engineById } from "@vex/core/engines/catalog"
import { APICallError, generateText } from "ai"

import { modelFor } from "../api/api-models"
import type { EngineDeps } from "../api/engine-deps"

/** The OpenCode Go model Vex selects for a new GitHub reviewer. */
export const DEFAULT_REVIEW_MODEL = "hy4-flash-free"

const REVIEW_OUTPUT_TOKENS = 2400

/** Only retry temporary provider errors reported by the model adapter. */
export function isRetryableReviewError(cause: unknown): cause is APICallError {
  return APICallError.isInstance(cause) && cause.isRetryable
}

interface ReviewGeneration {
  apiKey: string
  model: string
  system: string
  prompt: string
  signal: AbortSignal
}

/** Run one bounded, tool-free review pass using the owner's OpenCode Go key. */
export async function generateReviewText(
  deps: EngineDeps,
  input: ReviewGeneration,
): Promise<string> {
  const profile = engineById("opencode-go")

  if (profile?.keyProvider !== "opencode-go") throw new Error("OpenCode Go is unavailable")

  const { text } = await generateText({
    model: modelFor(profile, deps, { model: input.model, apiKey: input.apiKey }),
    system: input.system,
    prompt: input.prompt,
    abortSignal: input.signal,
    maxOutputTokens: REVIEW_OUTPUT_TOKENS,
    maxRetries: 0,
  })

  return text
}
