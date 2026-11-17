import { z } from "zod"

import { AttachmentRefs } from "../attachments/schema"

/** Bot to bot (`message_bot`): the DO RPC inputs between the asking and the answering BotAgent. */

/** A task one bot hands another; `taskId` is the asker's key for it, unique per asking bot. */
export const BotRequestInput = z.object({
  from: z.object({ id: z.int().positive(), name: z.string().min(1) }),
  taskId: z.string().min(1).max(200),
  text: z.string().max(100_000),
  hops: z.int().nonnegative(),
  attachments: AttachmentRefs.default([]),
})

export type BotRequestInput = z.input<typeof BotRequestInput>

/** How a task ended, sent back to the asker. `files` are the ones the answering turn shared. */
export const BotAnswerInput = z.object({
  taskId: z.string().min(1).max(200),
  fromBotId: z.int().positive(),
  outcome: z.enum(["answered", "blocked"]),
  text: z.string().max(100_000),
  files: AttachmentRefs.default([]),
})

export type BotAnswerInput = z.input<typeof BotAnswerInput>
