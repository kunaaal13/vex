import { z } from "zod"

import { AttachmentRefs } from "../attachments/schema"
import { MAX_MESSAGE_LENGTH } from "./events"
import { ThreadId } from "./ids"

/** A message waiting for the running turn to finish. */
export const QueuedMessage = z.object({
  id: z.int().positive(),
  text: z.string(),
  attachments: AttachmentRefs.default([]),
  heldBySteer: z.literal(true).optional(),
})

export type QueuedMessage = z.infer<typeof QueuedMessage>

/** A thread's queue; `paused` after a stop or a failed turn, until Resume or Steer. */
export const ThreadQueue = z.object({ items: z.array(QueuedMessage), paused: z.boolean() })

export type ThreadQueue = z.infer<typeof ThreadQueue>

export const QueuedItemInput = z.object({ threadId: ThreadId, id: z.int().positive() })

export type QueuedItemInput = z.infer<typeof QueuedItemInput>

/** New text for a queued message that has not started; empty only when it carries files. */
export const UpdateQueuedInput = QueuedItemInput.extend({
  text: z.string().trim().max(MAX_MESSAGE_LENGTH),
})

export type UpdateQueuedInput = z.infer<typeof UpdateQueuedInput>
