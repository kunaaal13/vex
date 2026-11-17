import { WORKERS_AI } from "@vex/core/engines/catalog"
import { generateText } from "ai"

import { modelFor } from "../api/api-models"
import type { EngineDeps } from "../api/engine-deps"

/** Runs a tool-free Workers AI generation, leaving output cleanup to its caller. */
export async function generateWorkersAiText(
  deps: EngineDeps,
  prompt: string,
  options: { model: string; purpose: string; maxOutputTokens: number },
): Promise<string> {
  const { text } = await generateText({
    model: modelFor(WORKERS_AI, deps, {
      model: options.model,
      metadata: { purpose: options.purpose },
    }),
    prompt,
    maxOutputTokens: options.maxOutputTokens,
  })

  return text
}
