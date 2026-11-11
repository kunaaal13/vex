import { generateText } from "ai"

import { modelFor } from "./api-models"
import { WORKERS_AI } from "./catalog"
import type { EngineDeps } from "./engine"

/**
 * Chat summaries for context compaction come from the default Workers AI model: no user key
 * needed and the same for every engine, so a CLI bot compacts as an API bot does.
 */
export const SUMMARY_MODEL = WORKERS_AI.defaultModel

/** One tool-free call that condenses older messages (`compactionPrompt`). Returns the text. */
export async function generateSummary(deps: EngineDeps, prompt: string): Promise<string> {
  const { text } = await generateText({
    model: modelFor(WORKERS_AI, deps, {
      model: SUMMARY_MODEL,
      metadata: { purpose: "chat-compaction" },
    }),
    prompt,
    maxOutputTokens: 1_500,
  })

  return text.trim()
}
