import { WORKERS_AI } from "@vex/core/engines/catalog"
import { generateText } from "ai"

import { modelFor } from "../api/api-models"
import type { EngineDeps } from "../api/engine-deps"

/**
 * Chat summaries for context compaction come from the default Workers AI model: no user key
 * needed and the same for every engine, so a CLI bot compacts as an API bot does.
 */
export const SUMMARY_MODEL = WORKERS_AI.defaultModel

/** One tool-free call on `SUMMARY_MODEL`; `purpose` labels it in AI Gateway logs. */
export async function workersAiText(
  deps: EngineDeps,
  prompt: string,
  options: { purpose: string; maxOutputTokens: number },
): Promise<string> {
  const { text } = await generateText({
    model: modelFor(WORKERS_AI, deps, {
      model: SUMMARY_MODEL,
      metadata: { purpose: options.purpose },
    }),
    prompt,
    maxOutputTokens: options.maxOutputTokens,
  })

  return text.trim()
}

/** Condenses older messages (`compactionPrompt`). Returns the summary. */
export function generateSummary(deps: EngineDeps, prompt: string): Promise<string> {
  return workersAiText(deps, prompt, { purpose: "chat-compaction", maxOutputTokens: 1_500 })
}
