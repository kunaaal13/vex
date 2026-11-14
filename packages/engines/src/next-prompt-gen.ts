import { generateText } from "ai"

import { modelFor } from "./api-models"
import type { EngineProfile } from "./catalog"
import type { EngineDeps } from "./engine"
import { workersAiText } from "./summary-gen"

/** The longest a suggested next prompt's answer may run, in tokens. */
const NEXT_PROMPT_TOKENS = 40

/**
 * One short, tool-free call for the composer's suggested next prompt (`nextPromptPrompt`). With
 * `bot` it runs on the bot's own model and key; without, on Workers AI. Returns the raw text.
 */
export async function generateNextPrompt(
  deps: EngineDeps,
  prompt: string,
  bot: { profile: EngineProfile; model: string; apiKey: string } | null,
): Promise<string> {
  if (!bot) {
    return workersAiText(deps, prompt, {
      purpose: "next-prompt",
      maxOutputTokens: NEXT_PROMPT_TOKENS,
    })
  }

  const { text } = await generateText({
    model: modelFor(bot.profile, deps, {
      model: bot.model,
      apiKey: bot.apiKey,
      metadata: { purpose: "next-prompt" },
    }),
    prompt,
    maxOutputTokens: NEXT_PROMPT_TOKENS,
  })

  return text
}
