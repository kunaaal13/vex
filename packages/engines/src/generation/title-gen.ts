import { WORKERS_AI } from "@vex/core/engines/catalog"
import { generateText } from "ai"

import { modelFor } from "../api/api-models"
import type { EngineDeps } from "../api/engine-deps"

/** Every bot's chats are named by this one small Workers AI model: cheap, and no user key needed. */
export const TITLE_MODEL = "@cf/meta/llama-3.2-1b-instruct"

/** One short, tool-free call for a chat title. Returns the model's raw text. */
export async function generateTitle(deps: EngineDeps, prompt: string): Promise<string> {
  const { text } = await generateText({
    model: modelFor(WORKERS_AI, deps, { model: TITLE_MODEL, metadata: { purpose: "chat-title" } }),
    prompt,
    maxOutputTokens: 30,
  })

  return text
}
