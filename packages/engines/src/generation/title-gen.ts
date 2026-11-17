import type { EngineDeps } from "../api/engine-deps"
import { generateWorkersAiText } from "./workers-ai"

/** Every bot's chats are named by this one small Workers AI model: cheap, and no user key needed. */
export const TITLE_MODEL = "@cf/meta/llama-3.2-1b-instruct"

/** One short, tool-free call for a chat title. Returns the model's raw text. */
export async function generateTitle(deps: EngineDeps, prompt: string): Promise<string> {
  return generateWorkersAiText(deps, prompt, {
    model: TITLE_MODEL,
    purpose: "chat-title",
    maxOutputTokens: 30,
  })
}
