import type { EngineDeps } from "../api/engine-deps"
import { generateWorkersAiText } from "./workers-ai"

/** Writing a bot's role needs more care than a chat title: a larger Workers AI model, still no key. */
export const ROLE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"

/** One tool-free call that drafts a bot's role from a prompt. Returns the model's raw text. */
export async function generateRole(deps: EngineDeps, prompt: string): Promise<string> {
  return generateWorkersAiText(deps, prompt, {
    model: ROLE_MODEL,
    purpose: "bot-role",
    maxOutputTokens: 900,
  })
}
