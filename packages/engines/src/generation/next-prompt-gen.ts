import type { EngineProfile } from "@vex/core/engines/catalog"
import { generateText } from "ai"

import { type ModelChoice, modelFor } from "../api/api-models"
import type { EngineDeps } from "../api/engine-deps"
import { workersAiText } from "./summary-gen"

/**
 * The most a suggested next prompt's call may write, in tokens. Workers AI's default model reasons
 * before it answers, and that counts too: a small cap left the answer empty. `cleanNextPrompt`
 * still cuts the suggestion to one short line.
 */
const NEXT_PROMPT_TOKENS = 600

/**
 * One short, tool-free call for the composer's suggested next prompt (`nextPromptPrompt`). With
 * `bot` it runs on the bot's own model and key; without, on Workers AI. Returns the raw text.
 */
export async function generateNextPrompt(
  deps: EngineDeps,
  prompt: string,
  bot: { profile: EngineProfile; model: string; apiKey: string; baseUrl?: string } | null,
): Promise<string> {
  if (!bot) {
    return workersAiText(deps, prompt, {
      purpose: "next-prompt",
      maxOutputTokens: NEXT_PROMPT_TOKENS,
    })
  }

  const choice: ModelChoice = { model: bot.model, apiKey: bot.apiKey }

  if (bot.baseUrl) choice.baseUrl = bot.baseUrl

  const { text } = await generateText({
    model: modelFor(bot.profile, deps, { ...choice, metadata: { purpose: "next-prompt" } }),
    prompt,
    maxOutputTokens: NEXT_PROMPT_TOKENS,
    // A suggestion is a second paid call: one attempt, never an SDK retry of work already accepted.
    maxRetries: 0,
  })

  return text
}
