import { greetingQuestions } from "@vex/core/engines/jev-questions"
import { GreetingContext } from "@vex/core/protocol/hub-socket"
import { z } from "zod"

import { systemOne } from "./typesafe-client"

const Answer = z.object({
  focus: z.object({ type: z.literal("choice"), choice: GreetingContext.shape.focus }),
  sensitive: z.object({ type: z.literal("noul"), noul: z.number().min(0).max(1) }),
})

const GENTLE_THRESHOLD = 0.6

/**
 * Classify a submitted request for a later greeting.
 * Server-only: never send the API key to the renderer.
 */
export async function classifyGreetingContext(
  apiKey: string,
  text: string,
  log?: (line: string) => void,
): Promise<GreetingContext> {
  const answers = await systemOne({
    apiKey,
    state: { request: text },
    questions: greetingQuestions(),
    schema: Answer,
    ...(log ? { log } : {}),
  })

  return {
    focus: answers.focus.choice,
    gentle: answers.sensitive.noul >= GENTLE_THRESHOLD,
  }
}
