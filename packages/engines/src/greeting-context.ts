import { GreetingContext } from "@vex/protocol/hub-socket"
import { z } from "zod"

const Answer = z.object({
  answers: z.object({
    focus: z.object({ type: z.literal("choice"), choice: GreetingContext.shape.focus }),
    sensitive: z.object({ type: z.literal("noul"), noul: z.number().min(0).max(1) }),
  }),
})

/** Classify a submitted request for a later greeting; never send the API key to the renderer. */
export async function classifyGreetingContext(
  apiKey: string,
  text: string,
): Promise<GreetingContext> {
  const response = await fetch("https://api.typesafe.ai/v1/systemone", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      model: "jev-latest",
      state: { request: text },
      questions: {
        focus: {
          type: "choice",
          instructions: "What kind of work does the request primarily ask for?",
          criteria: {
            writing: "Writing or editing text",
            planning: "Planning, organizing or scheduling",
            research: "Finding or investigating information",
            other: "Another task, or no clear task",
          },
        },
        sensitive: {
          type: "noul",
          instructions: "Does the request discuss a sensitive or distressing subject?",
        },
      },
    }),
  })

  if (!response.ok) throw new Error(`TypeSafe greeting request returned HTTP ${response.status}`)

  const result = Answer.parse(await response.json())

  return { focus: result.answers.focus.choice, gentle: result.answers.sensitive.noul >= 0.3 }
}
