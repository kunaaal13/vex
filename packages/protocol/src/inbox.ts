import { z } from "zod"

import { BotId } from "./hub-socket"
import { ThreadId } from "./ids"

/**
 * One thing across the user's bots worth their attention, newest activity first. `card`, `limit`
 * and `routine` need the user; `working` is in progress; `unread` and `failed` finished unseen.
 */
export const InboxKind = z.enum(["card", "limit", "routine", "working", "unread", "failed"])

export type InboxKind = z.infer<typeof InboxKind>

export const InboxItem = z.object({
  kind: InboxKind,
  botId: BotId,
  threadId: ThreadId,
  threadTitle: z.string(),
  text: z.string(),
  at: z.int(),
})

export type InboxItem = z.infer<typeof InboxItem>

/** The UserHub's broadcast whenever any bot's inbox changes: the whole inbox. */
export const InboxMessage = z.object({ type: z.literal("inbox"), items: z.array(InboxItem) })

export type InboxMessage = z.infer<typeof InboxMessage>

/** The browser has read a chat up to `seq`: its replies so far are no longer unread. */
export const MarkSeenInput = z.object({ threadId: ThreadId, seq: z.int().nonnegative() })

export type MarkSeenInput = z.infer<typeof MarkSeenInput>
