import { z } from "zod"

/** One prior message as an engine sees it. */
export const TurnMessage = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
})

export type TurnMessage = z.infer<typeof TurnMessage>

/** Everything an engine needs to run one turn: the system prompt and the conversation so far, ending on the user. */
export const TurnInput = z.object({
  system: z.string(),
  messages: z.array(TurnMessage).min(1),
})

export type TurnInput = z.infer<typeof TurnInput>
