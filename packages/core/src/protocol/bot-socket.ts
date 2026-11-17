import { z } from "zod"

import { AttachmentRefs } from "./attachments"
import { ChatLink } from "./chat-links"
import { CliCommand } from "./engine-event"
import { DenyReason, EventRecord, MAX_MESSAGE_LENGTH, MAX_REPLY_LENGTH } from "./event-log"
import { ClientId, Seq, ThreadId, TurnId } from "./ids"
import { ChatProject, ChatRunner } from "./projects"
import { SecondOpinionMessage } from "./second-opinion"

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

/** New text for a queued message that has not started; empty only when it carries files. */
export const UpdateQueuedInput = QueuedItemInput.extend({
  text: z.string().trim().max(MAX_MESSAGE_LENGTH),
})

export type UpdateQueuedInput = z.infer<typeof UpdateQueuedInput>

/**
 * Replay the thread's events after `fromSeq`, then stream live ones. `fromSeq` 0 opens the chat:
 * only its latest turns come back (`ThreadReplay.window`), and `history` pages older ones.
 */
export const SubscribeInput = z.object({
  threadId: ThreadId,
  fromSeq: z.int().nonnegative(),
})

export type SubscribeInput = z.infer<typeof SubscribeInput>

/** Which turns a page of history holds: every turn from `fromTurn` on (0: from the first). */
export const ThreadWindow = z.object({
  fromTurn: z.int().nonnegative(),
  /** Older turns exist before `fromTurn`. */
  hasEarlier: z.boolean(),
})

export type ThreadWindow = z.infer<typeof ThreadWindow>

/**
 * What `subscribe` returns. `events` are compacted for the browser (text runs merged, superseded
 * reasoning and gauges dropped, tool bodies clipped), so `cursor`, the newest seq they cover, is
 * what the next resume sends as `fromSeq`. `window` is set when `fromSeq` was 0.
 */
export const ThreadReplay = z.object({
  events: z.array(EventRecord),
  cursor: z.int().nonnegative(),
  window: ThreadWindow.nullable(),
})

export type ThreadReplay = z.infer<typeof ThreadReplay>

/** Load the turns before `beforeTurn` (a page's `fromTurn`), a window's worth. */
export const HistoryInput = z.object({ threadId: ThreadId, beforeTurn: TurnId })

export type HistoryInput = z.infer<typeof HistoryInput>

/** Older turns of a chat, compacted like a replay; fold them before the ones already shown. */
export const HistoryPage = ThreadWindow.extend({ events: z.array(EventRecord) })

export type HistoryPage = z.infer<typeof HistoryPage>

/** Load a window of turns after a historical turn. */
export const HistoryAfterInput = z.object({ threadId: ThreadId, afterTurn: TurnId })

export type HistoryAfterInput = z.infer<typeof HistoryAfterInput>

/** Newer turns of a chat, compacted like a replay. */
export const HistoryAfterPage = z.object({
  events: z.array(EventRecord),
  throughTurn: TurnId,
  hasLater: z.boolean(),
})

export type HistoryAfterPage = z.infer<typeof HistoryAfterPage>

/** One tool call's whole input and result, for a chip whose event carried only previews. */
export const ToolCallInput = z.object({
  threadId: ThreadId,
  turnId: TurnId,
  callId: z.string().min(1).max(200),
})

export type ToolCallInput = z.infer<typeof ToolCallInput>

/** The patches of one `changes` event, by its seq: the turn's and the chat's so far. */
export const ChangesPatchInput = z.object({ seq: Seq })

export type ChangesPatchInput = z.infer<typeof ChangesPatchInput>

export const ChangesPatch = z.object({ patch: z.string(), chatPatch: z.string() })

export type ChangesPatch = z.infer<typeof ChangesPatch>

/** A tool call's input and result as text (capped); `output` is null while it runs. */
export const ToolCallDetail = z.object({ input: z.string(), output: z.string().nullable() })

export type ToolCallDetail = z.infer<typeof ToolCallDetail>

/**
 * Settle an open approval card. `reason` goes with a denial only, as the user's words. `turn`
 * allows this call and later ones of the same kind for the rest of the turn.
 */
export const AnswerInput = z.object({
  cardId: z.string().min(1),
  decision: z.enum(["allow", "deny", "always", "turn"]),
  reason: DenyReason.optional(),
  /** A question card's answer (`ask_user`): a choice's label or the user's own words. */
  reply: z.string().trim().min(1).max(MAX_REPLY_LENGTH).optional(),
})

export type AnswerInput = z.input<typeof AnswerInput>

export const RuleMode = z.enum(["allow", "ask", "block"])

export type RuleMode = z.infer<typeof RuleMode>

/** Save a rule for an action class (`mcp:<server>`, …); `null` removes it, back to the default. */
export const SetRuleInput = z.object({
  actionClass: z.string().min(1).max(100),
  mode: RuleMode.nullable(),
})

export type SetRuleInput = z.infer<typeof SetRuleInput>

/**
 * How much a chat asks before its bot acts (the composer's mode): `ask` follows the rules,
 * `edits` also lets a CLI change files in the bot's folder without a card, `full` turns every
 * ask into allow. Saved blocks and background turns are never relaxed.
 */
export const ApprovalMode = z.enum(["ask", "edits", "full"])

export type ApprovalMode = z.infer<typeof ApprovalMode>

/** One chat with a bot, as the chat list shows it. */
export const ThreadSummary = z.object({
  id: ThreadId,
  /** From the first message unless renamed; null until then. */
  title: z.string().nullable(),
  createdAt: z.int(),
  /** When anything last happened in it, for ordering the list. */
  lastAt: z.int(),
  approvalMode: ApprovalMode,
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

export const SetApprovalModeInput = z.object({ threadId: ThreadId, mode: ApprovalMode })

export type SetApprovalModeInput = z.infer<typeof SetApprovalModeInput>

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

/** A page of message previews after a sequence number. */
export const MessageTrailInput = ThreadIdInput.extend({ afterSeq: z.int().nonnegative() })

export type MessageTrailInput = z.infer<typeof MessageTrailInput>

/** One memory file as the memory page lists it. */
export const MemoryFileSummary = z.object({
  path: z.string(),
  size: z.int(),
  updatedAt: z.int(),
  /** Bumped on every write; a save sends the one it started from. */
  rev: z.int().positive(),
})

export type MemoryFileSummary = z.infer<typeof MemoryFileSummary>

export const MemoryPathInput = z.object({ path: z.string().min(1).max(120) })

export type MemoryPathInput = z.infer<typeof MemoryPathInput>

/**
 * Replace (or create) a memory file from the memory page. `expectedRev` is the revision the editor
 * loaded (0 for a new file); a file changed since is not overwritten.
 */
export const WriteMemoryInput = z.object({
  path: z.string().min(1).max(120),
  body: z.string().max(20_000),
  expectedRev: z.int().nonnegative(),
})

export type WriteMemoryInput = z.infer<typeof WriteMemoryInput>

/** Delete a memory file, only if it is still the revision the user saw. */
export const DeleteMemoryInput = MemoryPathInput.extend({ expectedRev: z.int().positive() })

export type DeleteMemoryInput = z.infer<typeof DeleteMemoryInput>

export const SocketErrorCode = z.enum([
  "busy",
  "invalid_input",
  "not_found",
  "engine_failed",
  "conflict",
])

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

/**
 * The slash commands the bot's CLI engine offered at its last session (`engine` is its name, as
 * "Claude Code"), for the composer's `/` menu. Empty for API engines and before a CLI's first turn.
 */
export const CliCommands = z.object({
  engineId: z.string(),
  engine: z.string(),
  commands: z.array(CliCommand),
})

export type CliCommands = z.infer<typeof CliCommands>

/** The bot's CLI commands changed. */
export const CommandsMessage = CliCommands.extend({ type: z.literal("commands") })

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

/** The bot's pinned messages changed; newest pin first. */
export const PinsMessage = z.object({ type: z.literal("pins"), pins: z.array(PinnedMessage) })

export const ServerMessage = z.discriminatedUnion("type", [
  EventsMessage,
  SocketErrorMessage,
  ThreadsMessage,
  ScreenMessage,
  QueueMessage,
  LimitMessage,
  CommandsMessage,
  PinsMessage,
  SecondOpinionMessage,
])

export type ServerMessage = z.infer<typeof ServerMessage>
