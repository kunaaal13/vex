import { z } from "zod"

import { HtmlView } from "../attachments/html-view-schema"
import { AttachmentRef } from "../attachments/schema"
import { QuickReplies, Reaction, ShowBlocks, SkillSuggestion } from "../chat/reply-blocks"
import { JsonValue } from "../utils/json"

/** What every engine (API or CLI) emits during a turn. The `type` values are also event-log types. */

export const TextEvent = z.object({ type: z.literal("text"), delta: z.string() })

export const ReasoningEvent = z.object({ type: z.literal("reasoning"), delta: z.string() })

/** What a call does, as a CLI reports it (ACP's tool kinds); built-in and MCP calls have none. */
export const ToolKind = z.enum([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
])

export type ToolKind = z.infer<typeof ToolKind>

/** The most text one side of a file diff keeps; longer files are cut, with a note. */
export const MAX_DIFF_TEXT = 40_000

/** One file a call changes: its text before (null for a new file) and after. */
export const FileDiff = z.object({
  path: z.string(),
  oldText: z.string().max(MAX_DIFF_TEXT).nullable(),
  newText: z.string().max(MAX_DIFF_TEXT),
})

export type FileDiff = z.infer<typeof FileDiff>

export const ToolStartEvent = z.object({
  type: z.literal("tool_start"),
  callId: z.string(),
  name: z.string(),
  input: JsonValue,
  kind: ToolKind.optional(),
  /** Files the call will change, when the CLI says so up front. */
  diffs: z.array(FileDiff).optional(),
  /**
   * Set when a CLI subagent made this call: the `callId` of the call that started the subagent
   * (Claude Code's Agent or Task tool), so the chat shows it as one of that subagent's steps.
   */
  parentCallId: z.string().optional(),
})

/**
 * The call `callId` started a CLI subagent working on `task` (Claude Code's Agent or Task tool,
 * Codex's `spawnAgent`). It follows the call's `tool_start`; a later one for the same call names
 * the task better once the CLI has streamed the call's input.
 */
export const SubagentEvent = z.object({
  type: z.literal("subagent"),
  callId: z.string(),
  task: z.string(),
})

/** The most text a `RoleChange` keeps per side; roles are capped well below it. */
const MAX_ROLE_CHANGE_TEXT = 10_000

/**
 * A bot's instructions (its role) changed by a bot rather than the user: which bot, its name then,
 * and the text before and after. The chat shows it as "Updated its instructions" with View / Undo.
 */
export const RoleChange = z.object({
  botId: z.int().positive(),
  bot: z.string(),
  before: z.string().max(MAX_ROLE_CHANGE_TEXT),
  after: z.string().max(MAX_ROLE_CHANGE_TEXT),
})

export type RoleChange = z.infer<typeof RoleChange>

export const ToolEndEvent = z.object({
  type: z.literal("tool_end"),
  callId: z.string(),
  output: JsonValue,
  ok: z.boolean(),
  /** Files the call shared with the user (`file_create`), stored in R2 like uploads. */
  files: z.array(AttachmentRef).optional(),
  /** The view the call rendered (`render_html`), shown sandboxed under it. */
  view: HtmlView.optional(),
  /** Files the call changed (a CLI's edits). */
  diffs: z.array(FileDiff).optional(),
  /** The blocks the call drew (`show`): numbers, lists, callouts and buttons under it. */
  blocks: ShowBlocks.optional(),
  /** Replies the user can tap (`suggest_replies`), shown under a cleanly finished latest turn. */
  replies: QuickReplies.optional(),
  /** A workflow the bot thinks worth keeping (`skill_suggest`); the turn footer offers to save it. */
  skill: SkillSuggestion.optional(),
  /** The emoji the call put on the user's message (`react`), shown as a badge on it. */
  reaction: Reaction.optional(),
  /** A bot's instructions the call rewrote, before and after, so the chat can show and undo it. */
  roleChange: RoleChange.optional(),
})

/** A call shown the way a person reads it, on its approval card. */
export const CallPreview = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("email"),
    to: z.string(),
    cc: z.string().optional(),
    subject: z.string(),
    body: z.string(),
  }),
  z.object({ kind: z.literal("command"), command: z.string() }),
  z.object({ kind: z.literal("diff"), diffs: z.array(FileDiff) }),
  z.object({
    kind: z.literal("fields"),
    fields: z.array(z.object({ label: z.string(), value: z.string() })),
  }),
])

export type CallPreview = z.infer<typeof CallPreview>

export const ApprovalEvent = z.object({
  type: z.literal("approval"),
  cardId: z.string(),
  action: z.string(),
  detail: z.string(),
  /** The call's arguments, for cards that draw a preview of them (Vector's plans). */
  input: JsonValue.optional(),
  /** What the call would do, drawn readably on the card (an email, a command, a diff). */
  preview: CallPreview.optional(),
  /**
   * How many times in a row the user allowed this tool before (since their last denial), so the
   * card can suggest Always allow. Absent on older events and on handoff cards.
   */
  allowedBefore: z.int().nonnegative().optional(),
  /**
   * Set when a CLI subagent's step asks: the `callId` of the call that started the subagent, so
   * the chat shows the card inside that subagent's row. Absent on older events; the card's id is
   * then the step's own `callId`, whose `tool_start` names the parent.
   */
  parentCallId: z.string().optional(),
})

export const QuestionEvent = z.object({
  type: z.literal("question"),
  cardId: z.string(),
  text: z.string(),
  options: z.array(z.string()).optional(),
})

export const UsageEvent = z.object({
  type: z.literal("usage"),
  inputTokens: z.int().nonnegative(),
  outputTokens: z.int().nonnegative(),
  costMicros: z.int().nonnegative().optional(),
  /** Tokens the last request carried (its input plus output): how full the context is now. */
  contextTokens: z.int().nonnegative().optional(),
})

/** The agent's plan for this turn (a CLI's task list); each event replaces the last. */
export const PlanEvent = z.object({
  type: z.literal("plan"),
  entries: z.array(
    z.object({
      content: z.string(),
      status: z.enum(["pending", "in_progress", "completed"]),
    }),
  ),
})

/** How full the CLI's context window is, in tokens. */
export const ContextEvent = z.object({
  type: z.literal("context"),
  used: z.int().nonnegative(),
  size: z.int().positive(),
})

/** One file a turn (or a whole chat) changed in the bot's folder, from git. */
export const ChangedFile = z.object({
  path: z.string(),
  /** The path before a rename. */
  oldPath: z.string().optional(),
  status: z.enum(["added", "modified", "deleted", "renamed"]),
  added: z.int().nonnegative(),
  removed: z.int().nonnegative(),
  binary: z.literal(true).optional(),
})

export type ChangedFile = z.infer<typeof ChangedFile>

/**
 * A checkpoint the bot's folder can be put back to: a turn's before-capture
 * (`refs/kriya/turns/<chat>/<turn>`) or the capture taken just before the last restore
 * (`refs/kriya/undo`). Only these refs, so a restore never reaches anything else in the repo.
 *
 * Both prefixes are accepted for records made by either version. The wire uses `refs/kriya/…`
 * because older desktops and runners only accept that prefix.
 */
export const CheckpointRef = z
  .string()
  .regex(/^refs\/(?:kriya|vex)\/(?:turns\/[\w-]+\/\d+|undo)$/, "Not a checkpoint ref")

export type CheckpointRef = z.infer<typeof CheckpointRef>

/** The checkpoint name understood by both old and current clients. */
export function checkpointWireRef(ref: CheckpointRef): CheckpointRef {
  return ref.replace(/^refs\/vex\//, "refs/kriya/")
}

/**
 * What a CLI turn changed in the bot's folder, from checkpoints before and after it: the turn's
 * files and unified patch, and the chat's so far (from its first turn). A patch too large to keep
 * is empty, with `truncated`; the files still count. `turnRef` keeps the folder as it was before
 * the turn, so it can be restored; older events have none.
 */
export const ChangesEvent = z.object({
  type: z.literal("changes"),
  files: z.array(ChangedFile),
  patch: z.string(),
  chatFiles: z.array(ChangedFile),
  chatPatch: z.string(),
  truncated: z.literal(true).optional(),
  turnRef: CheckpointRef.optional(),
  /**
   * Nested git repositories in the folder, by path: checkpoints record only which commit each is
   * on, so their files are neither diffed nor restored. Absent from older runners.
   */
  uncovered: z.array(z.string()).max(50).optional(),
})

export type ChangesEvent = z.infer<typeof ChangesEvent>

/** What a restore did to the bot's folder: files written back and files removed. */
export const RestoreResult = z.object({
  restored: z.int().nonnegative(),
  removed: z.int().nonnegative(),
  /** Nested git repositories the restore left as they were (see `ChangesEvent.uncovered`). */
  uncovered: z.array(z.string()).max(50).optional(),
})

export type RestoreResult = z.infer<typeof RestoreResult>
/** One of the CLI's own slash commands, from ACP `available_commands_update`. */
export const CliCommand = z.object({
  name: z.string(),
  description: z.string(),
  /** What to type after the command, when it takes input. */
  hint: z.string().optional(),
})

export type CliCommand = z.infer<typeof CliCommand>

/**
 * The CLI's slash commands now (each replaces the last). Not logged: the BotAgent keeps the
 * latest list for the composer's `/` menu.
 */
export const CommandsEvent = z.object({
  type: z.literal("commands"),
  commands: z.array(CliCommand),
})

/** Turn finished. `resumeCursor` is the CLI's own session id, when the engine has one. */
export const TurnDoneEvent = z.object({
  type: z.literal("done"),
  resumeCursor: z.string().optional(),
})

/** Turn failed; the turn ends after this event. */
export const TurnErrorEvent = z.object({ type: z.literal("error"), message: z.string() })

/** The engine events the bot's log keeps: all but `commands`. */
export const LoggedEngineEvent = z.discriminatedUnion("type", [
  TextEvent,
  ReasoningEvent,
  ToolStartEvent,
  SubagentEvent,
  ToolEndEvent,
  ApprovalEvent,
  QuestionEvent,
  UsageEvent,
  PlanEvent,
  ContextEvent,
  ChangesEvent,
  TurnDoneEvent,
  TurnErrorEvent,
])

export type LoggedEngineEvent = z.infer<typeof LoggedEngineEvent>

export const EngineEvent = z.discriminatedUnion("type", [
  ...LoggedEngineEvent.options,
  CommandsEvent,
])

export type EngineEvent = z.infer<typeof EngineEvent>
