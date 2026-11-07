import { z } from "zod"

import { AttachmentRefs } from "./attachments"
import { EventRecord, MAX_MESSAGE_LENGTH } from "./event-log"
import { ClientId, ThreadId } from "./ids"

/** Messages on a browser ↔ BotAgent WebSocket. Inputs are callable arguments; server messages are broadcasts. */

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
  })
  .refine((input) => input.text.length > 0 || input.attachments.length > 0, {
    message: "Write a message or attach a file",
    path: ["text"],
  })

export type SendInput = z.input<typeof SendInput>

/** A message waiting for the running turn to finish. */
export const QueuedMessage = z.object({
  id: z.int().positive(),
  text: z.string(),
  attachments: AttachmentRefs.default([]),
})

export type QueuedMessage = z.infer<typeof QueuedMessage>

/** A thread's queue; `paused` after a stop or a failed turn, until Resume or Steer. */
export const ThreadQueue = z.object({ items: z.array(QueuedMessage), paused: z.boolean() })

export type ThreadQueue = z.infer<typeof ThreadQueue>

export const QueuedItemInput = z.object({ threadId: ThreadId, id: z.int().positive() })

export type QueuedItemInput = z.infer<typeof QueuedItemInput>

/** Replay the thread's events after `fromSeq` (0 for all), then stream live ones. */
export const SubscribeInput = z.object({
  threadId: ThreadId,
  fromSeq: z.int().nonnegative(),
})

export type SubscribeInput = z.infer<typeof SubscribeInput>

/** Settle an open approval card. */
export const AnswerInput = z.object({
  cardId: z.string().min(1),
  decision: z.enum(["allow", "deny", "always"]),
})

export type AnswerInput = z.infer<typeof AnswerInput>

export const RuleMode = z.enum(["allow", "ask", "block"])

export type RuleMode = z.infer<typeof RuleMode>

/** Save a rule for an action class (`mcp:<server>`, …); `null` removes it, back to the default. */
export const SetRuleInput = z.object({
  actionClass: z.string().min(1).max(100),
  mode: RuleMode.nullable(),
})

export type SetRuleInput = z.infer<typeof SetRuleInput>

/** One chat with a bot, as the chat list shows it. */
export const ThreadSummary = z.object({
  id: ThreadId,
  /** From the first message unless renamed; null until then. */
  title: z.string().nullable(),
  createdAt: z.int(),
  /** When anything last happened in it, for ordering the list. */
  lastAt: z.int(),
})

export type ThreadSummary = z.infer<typeof ThreadSummary>

export const RenameThreadInput = z.object({
  threadId: ThreadId,
  title: z.string().trim().min(1).max(80),
})

export type RenameThreadInput = z.infer<typeof RenameThreadInput>

/** Archive hides a chat from the list; its log stays. */
export const ThreadIdInput = z.object({ threadId: ThreadId })

export type ThreadIdInput = z.infer<typeof ThreadIdInput>

/** One memory file as the memory page lists it. */
export const MemoryFileSummary = z.object({
  path: z.string(),
  size: z.int(),
  updatedAt: z.int(),
})

export type MemoryFileSummary = z.infer<typeof MemoryFileSummary>

export const MemoryPathInput = z.object({ path: z.string().min(1).max(120) })

export type MemoryPathInput = z.infer<typeof MemoryPathInput>

/** Replace (or create) a memory file from the memory page. */
export const WriteMemoryInput = z.object({
  path: z.string().min(1).max(120),
  body: z.string().max(20_000),
})

export type WriteMemoryInput = z.infer<typeof WriteMemoryInput>

export const SocketErrorCode = z.enum(["busy", "invalid_input", "not_found", "engine_failed"])

export type SocketErrorCode = z.infer<typeof SocketErrorCode>

export const EventsMessage = z.object({
  type: z.literal("events"),
  threadId: ThreadId,
  events: z.array(EventRecord),
})

export const SocketErrorMessage = z.object({
  type: z.literal("error"),
  code: SocketErrorCode,
  message: z.string(),
})

/** The chat list changed (new, renamed, archived, or a first message gave one a title). */
export const ThreadsMessage = z.object({
  type: z.literal("threads"),
  threads: z.array(ThreadSummary),
})

/** A frame of a chat's browser tab (the Agent's screen); null `frame` means the tab closed. */
export const BrowserScreen = z.object({
  threadId: ThreadId,
  /** A JPEG, base64. */
  frame: z.string().nullable(),
  url: z.string(),
  at: z.int(),
})

export type BrowserScreen = z.infer<typeof BrowserScreen>

export const ScreenMessage = BrowserScreen.extend({ type: z.literal("screen") })

/** A chat hit its engine's plan or rate limit. `estimated`: the engine named no reset time. */
export const UsageLimit = z.object({
  engine: z.string(),
  resetsAt: z.int(),
  estimated: z.boolean(),
  /** The bot carries on by itself when the limit lifts. */
  autoResume: z.boolean(),
})

export type UsageLimit = z.infer<typeof UsageLimit>

/** A chat's usage limit changed (null: lifted or dismissed). */
export const LimitMessage = z.object({
  type: z.literal("limit"),
  threadId: ThreadId,
  limit: UsageLimit.nullable(),
})

export const SetLimitResumeInput = z.object({ threadId: ThreadId, on: z.boolean() })

export type SetLimitResumeInput = z.infer<typeof SetLimitResumeInput>

/** A thread's queue changed. */
export const QueueMessage = ThreadQueue.extend({ type: z.literal("queue"), threadId: ThreadId })

export const ScreenInput = z.object({ threadId: ThreadId })

export type ScreenInput = z.infer<typeof ScreenInput>

export const ServerMessage = z.discriminatedUnion("type", [
  EventsMessage,
  SocketErrorMessage,
  ThreadsMessage,
  ScreenMessage,
  QueueMessage,
  LimitMessage,
])

export type ServerMessage = z.infer<typeof ServerMessage>
