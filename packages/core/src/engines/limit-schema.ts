import { z } from "zod"

import { ThreadId } from "../chat/ids"

/** A chat hit its engine's plan or rate limit. `estimated`: the engine named no reset time. */
export const UsageLimit = z.object({
  engine: z.string(),
  resetsAt: z.int(),
  estimated: z.boolean(),
  /** The bot carries on by itself when the limit lifts. */
  autoResume: z.boolean(),
})

/** A provider plan or rate limit affecting a chat. */
export type UsageLimit = z.infer<typeof UsageLimit>

/** Enable or disable automatic resume when a chat's provider limit lifts. */
export const SetLimitResumeInput = z.object({ threadId: ThreadId, on: z.boolean() })

/** Parsed preference for resuming a provider-limited chat. */
export type SetLimitResumeInput = z.infer<typeof SetLimitResumeInput>
