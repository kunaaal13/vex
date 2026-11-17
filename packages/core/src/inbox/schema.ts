import { BotId } from "@vex/core/bots/schema"
import { z } from "zod"

import { ThreadId } from "../chat/ids"
import { CallPreview } from "../engines/events"

/**
 * One thing across the user's bots worth their attention, newest activity first. `card`, `limit`
 * and `routine` need the user; `working` is in progress; `unread` and `failed` finished unseen.
 */
export const InboxKind = z.enum(["card", "limit", "routine", "working", "unread", "failed"])

export type InboxKind = z.infer<typeof InboxKind>

/** A question card's choices (`ask_user`), and whether the user may type their own answer. */
export const InboxChoices = z.object({
  options: z.array(z.object({ label: z.string(), detail: z.string().optional() })),
  allowOther: z.boolean(),
})

export type InboxChoices = z.infer<typeof InboxChoices>

/**
 * The open card a `card` item stands for, as its approval event drew it, so the Inbox can answer
 * it in place: `choices` for a question, `preview` for a call drawn readably.
 */
export const InboxCard = z.object({
  id: z.string(),
  action: z.string(),
  detail: z.string(),
  choices: InboxChoices.optional(),
  preview: CallPreview.optional(),
})

export type InboxCard = z.infer<typeof InboxCard>

/** One item one bot reports for one of its chats; a `card` item carries its card. */
/** What a running turn is doing, on its working item: thinking, writing its reply, or using a tool. */
export const TurnActivity = z.object({
  phase: z.enum(["thinking", "writing", "tool"]),
  /** The tool in use, by name; null outside the `tool` phase. */
  tool: z.string().nullable(),
})

export type TurnActivity = z.infer<typeof TurnActivity>

export const InboxItem = z.object({
  kind: InboxKind,
  botId: BotId,
  threadId: ThreadId,
  threadTitle: z.string(),
  text: z.string(),
  at: z.int(),
  card: InboxCard.optional(),
  /** A working item only: what its turn is doing now, so the bot's face can show it. */
  activity: TurnActivity.optional(),
})

export type InboxItem = z.infer<typeof InboxItem>

/** An item as the user's inbox shows it: what the bot reported, plus whether its chat is pinned. */
export const InboxEntry = InboxItem.extend({ pinned: z.boolean() })

export type InboxEntry = z.infer<typeof InboxEntry>

/**
 * What the user did with one chat in the inbox, kept by the UserHub. `pinnedAt` keeps it on top;
 * `snoozedUntil` hides it until then (`snoozedAt` is when, so a newer ask wakes it early);
 * `doneAt` hides every item no newer than it. Times are epoch milliseconds; null means unset.
 */
export const InboxThreadState = z.object({
  pinnedAt: z.int().nullable(),
  snoozedAt: z.int().nullable(),
  snoozedUntil: z.int().nullable(),
  doneAt: z.int().nullable(),
})

export type InboxThreadState = z.infer<typeof InboxThreadState>

/** What the user can do to a chat from the inbox. `until` is when a snooze ends (epoch ms). */
export const InboxAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pin") }),
  z.object({ type: z.literal("unpin") }),
  z.object({ type: z.literal("snooze"), until: z.int().positive() }),
  z.object({ type: z.literal("done") }),
])

export type InboxAction = z.infer<typeof InboxAction>

/** Pin, unpin, snooze or mark done one chat of one bot. */
export const UpdateInboxThreadInput = z.object({
  botId: BotId,
  threadId: ThreadId,
  action: InboxAction,
})

export type UpdateInboxThreadInput = z.infer<typeof UpdateInboxThreadInput>

/** Puts one chat's inbox state back exactly as it was (Undo); null clears it. */
export const RestoreInboxThreadInput = z.object({
  botId: BotId,
  threadId: ThreadId,
  state: InboxThreadState.nullable(),
})

export type RestoreInboxThreadInput = z.infer<typeof RestoreInboxThreadInput>

/** The UserHub's broadcast whenever any bot's inbox changes: the whole inbox as shown. */
export const InboxMessage = z.object({ type: z.literal("inbox"), items: z.array(InboxEntry) })

export type InboxMessage = z.infer<typeof InboxMessage>

/** The browser has read a chat up to `seq`: its replies so far are no longer unread. */
export const MarkSeenInput = z.object({ threadId: ThreadId, seq: z.int().nonnegative() })

export type MarkSeenInput = z.infer<typeof MarkSeenInput>
