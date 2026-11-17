import { z } from "zod"

/** Code-level release gate for platform-funded contextual greetings. */
export const GREETING_JEV_ENABLED: boolean = true

/** A submitted home request, used only if contextual greetings are enabled. */
export const GreetingContextInput = z.object({ text: z.string().trim().min(1).max(2000) })
export type GreetingContextInput = z.infer<typeof GreetingContextInput>

/** A short-lived classification; the request text is not stored with it. */
export const GreetingContext = z.object({
  focus: z.enum(["writing", "planning", "research", "other"]),
  gentle: z.boolean(),
})
export type GreetingContext = z.infer<typeof GreetingContext>
