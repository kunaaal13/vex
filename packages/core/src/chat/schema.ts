import { z } from "zod"

import { AttachmentRefs } from "../attachments/schema"
import { ChatProject, ChatRunner } from "../projects/schema"
import { MAX_MESSAGE_LENGTH } from "./events"
import { ClientId, Seq, ThreadId, TurnId } from "./ids"
import { ChatLink } from "./links-schema"

/** Start a turn with the user's text and files; a message needs one or the other. */
export const SendInput = z
  .object({
    threadId: ThreadId,
    text: z.string().trim().max(MAX_MESSAGE_LENGTH),
    clientId: ClientId,
    /** Files uploaded with `POST /api/attachments`; the BotAgent re-reads their name and type from R2. */
    attachments: AttachmentRefs.default([]),
    /** The browser's IANA timezone, so routines set up from chat run on the user's clock. */
    timezone: z.string().max(64).optional(),
    /**
     * Compact the chat before answering (the composer's "Compact first" on a long, idle chat).
     * Ignored when the message queues behind a running turn.
     */
    compact: z.boolean().optional(),
  })
  .refine((input) => input.text.length > 0 || input.attachments.length > 0, {
    message: "Write a message or attach a file",
    path: ["text"],
  })

export type SendInput = z.input<typeof SendInput>
/** One chat with a bot, as the chat list shows it. */
export const ThreadSummary = z.object({
  id: ThreadId,
  /** From the first message unless renamed; null until then. */
  title: z.string().nullable(),
  createdAt: z.int(),
  /** When anything last happened in it, for ordering the list. */
  lastAt: z.int(),
  /**
   * A side chat (`/btw`): the chat it was forked from and its log's last copied seq, after which
   * its own messages start. Null for an ordinary chat.
   */
  side: z.object({ parentId: ThreadId, forkedSeq: z.int().nonnegative() }).nullable().default(null),
  /** The project the chat works in; null: the bot's own folder. */
  project: ChatProject.nullable().default(null),
  /** Where the chat runs when it says so itself; null: where its bot runs. */
  runner: ChatRunner.nullable().default(null),
  /** The pull request or issue the chat follows; null when none. */
  link: ChatLink.nullable().default(null),
})

export type ThreadSummary = z.infer<typeof ThreadSummary>
export const RenameThreadInput = z.object({
  threadId: ThreadId,
  title: z.string().trim().min(1).max(80),
})

export type RenameThreadInput = z.infer<typeof RenameThreadInput>

/** Copy a chat up to and including one turn into a new chat. `requestId` makes a repeat a no-op. */
export const BranchThreadInput = z.object({
  threadId: ThreadId,
  turnId: z.int().positive(),
  requestId: z.string().min(8).max(100),
})

export type BranchThreadInput = z.infer<typeof BranchThreadInput>

/**
 * `/btw`: fork a chat into a side chat with its context and ask `text` there, while the chat
 * itself keeps working. `requestId` makes a repeat a no-op.
 */
export const OpenSideChatInput = z.object({
  threadId: ThreadId,
  text: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
  requestId: z.string().min(8).max(100),
  timezone: z.string().max(64).optional(),
})

export type OpenSideChatInput = z.infer<typeof OpenSideChatInput>

/** The composer's ghost suggestion for the turn that just ended in a chat. */
export const NextPromptInput = z.object({ threadId: ThreadId, turnId: TurnId })

export type NextPromptInput = z.infer<typeof NextPromptInput>

/** A suggested next message for one turn; null `text` when there is none. */
export const NextPrompt = z.object({ turnId: TurnId, text: z.string().nullable() })

export type NextPrompt = z.infer<typeof NextPrompt>

/**
 * "Revert files": put a CLI bot's folder back to before the first turn from `fromTurnId` on that
 * changed files, alongside a branch or an edit that drops those turns.
 */
export const RevertFilesInput = z.object({ threadId: ThreadId, fromTurnId: z.int().positive() })

export type RevertFilesInput = z.infer<typeof RevertFilesInput>

/**
 * Undo the last "Revert files". `threadId` names the chat that reverted: a project chat keeps its
 * own undo; older apps send nothing and undo in the bot's folder.
 */
export const UndoRevertFilesInput = z.object({ threadId: ThreadId.optional() }).default({})

export type UndoRevertFilesInput = z.input<typeof UndoRevertFilesInput>

/** Archive hides a chat from the list; its log stays. */
export const ThreadIdInput = z.object({ threadId: ThreadId })

export type ThreadIdInput = z.infer<typeof ThreadIdInput>

/** A Stop request targets one displayed turn, not whichever turn is active on arrival. */
export const StopTurnInput = ThreadIdInput.extend({ turnId: TurnId })

export type StopTurnInput = z.infer<typeof StopTurnInput>

/** A page of message previews after a sequence number. */
export const MessageTrailInput = ThreadIdInput.extend({ afterSeq: z.int().nonnegative() })

export type MessageTrailInput = z.infer<typeof MessageTrailInput>
/** Who pinned a message: the user from its actions, or the bot with `pin_message`. */
export const PinAuthor = z.enum(["user", "bot"])

export type PinAuthor = z.infer<typeof PinAuthor>

/**
 * A pinned message, in any of the bot's chats: its `seq` (the message's first event, its identity),
 * its chat, who wrote it, an excerpt of its text, who pinned it and when.
 */
export const PinnedMessage = z.object({
  seq: Seq,
  threadId: ThreadId,
  role: z.enum(["user", "assistant"]),
  excerpt: z.string(),
  by: PinAuthor,
  at: z.int(),
})

export type PinnedMessage = z.infer<typeof PinnedMessage>

/** Pin or unpin one message by its `seq`. */
export const PinInput = z.object({ seq: Seq })

export type PinInput = z.infer<typeof PinInput>
