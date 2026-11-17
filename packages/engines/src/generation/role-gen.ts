import { WORKERS_AI } from "@vex/core/engines/catalog"
import { generateText } from "ai"

import { modelFor } from "../api/api-models"
import type { EngineDeps } from "../api/engine-deps"

/** Writing a bot's role needs more care than a chat title: a larger Workers AI model, still no key. */
export const ROLE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"

/** One tool-free call that drafts a bot's role from a prompt. Returns the model's raw text. */
export async function generateRole(deps: EngineDeps, prompt: string): Promise<string> {
  const { text } = await generateText({
    model: modelFor(WORKERS_AI, deps, { model: ROLE_MODEL, metadata: { purpose: "bot-role" } }),
    prompt,
    maxOutputTokens: 900,
  })

  return text
}
