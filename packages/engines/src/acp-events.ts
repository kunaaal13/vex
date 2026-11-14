import type {
  AvailableCommand,
  ContentBlock,
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
  ToolCallUpdate,
  ToolKind,
} from "@agentclientprotocol/sdk"
import {
  type CliCommand,
  type EngineEvent,
  type FileDiff,
  MAX_DIFF_TEXT,
} from "@kriyabot/protocol/engine-event"
import { toJsonValue } from "@kriyabot/protocol/json"
import type { ToolEffect } from "@kriyabot/protocol/tool-catalog"
import { errorMessage } from "@kriyabot/shared/errors"
import { hasKey, isString, isUndefined } from "@kriyabot/shared/guards"
import { z } from "zod"

import { cliScope, relativeTo } from "./cli-scope"

/** Pure translation between ACP and Kriyabot. No I/O. */

/**
 * Notices the CLI prints into its own reply, not the model's words: Codex's "Under-development
 * features enabled" warning (from a user's `[features]` in ~/.codex/config.toml). Dropped so
 * they never reach the chat.
 */
const CLI_NOTICES = [/Warning: Under-development features enabled:[^\n]*?config\.toml\.?\s*/g]

/** `text` without CLI notices; also used to clean replies saved before they were dropped. */
export function withoutCliNotices(text: string): string {
  return CLI_NOTICES.reduce((rest, notice) => rest.replace(notice, ""), text)
}

const OUTPUT_LIMIT = 4000

function blockText(block: ContentBlock): string {
  return block.type === "text" ? block.text : ""
}

/** At most this many files of one call keep their diff. */
const MAX_DIFF_FILES = 8

/** Text cut to `MAX_DIFF_TEXT`, so one huge file never bloats the log. */
const capDiffText = (text: string) =>
  text.length > MAX_DIFF_TEXT ? text.slice(0, MAX_DIFF_TEXT) : text

/**
 * The files a call's content changes (ACP `diff` items), capped, with paths inside `cwd` (the
 * bot's folder) made relative to it. Pure.
 */
export function diffsOf(content: ToolCallUpdate["content"], cwd = ""): FileDiff[] {
  const diffs: FileDiff[] = []

  for (const item of content ?? []) {
    if (item.type !== "diff" || diffs.length >= MAX_DIFF_FILES) continue

    diffs.push({
      path: cwd ? relativeTo(item.path, cwd) : item.path,
      oldText: isString(item.oldText) ? capDiffText(item.oldText) : null,
      newText: capDiffText(item.newText),
    })
  }

  return diffs
}

/** A finished call's output: its text content, else its raw output as JSON, capped. */
function toolOutputText({
  content,
  rawOutput,
}: Pick<ToolCallUpdate, "content" | "rawOutput">): string {
  const text = (content ?? [])
    .flatMap((item) => {
      const block = item.type === "content" ? blockText(item.content) : ""

      return block ? [block] : []
    })
    .join("\n")

  const output = text || (isUndefined(rawOutput) ? "" : JSON.stringify(rawOutput))

  return output.length > OUTPUT_LIMIT ? `${output.slice(0, OUTPUT_LIMIT)}…` : output
}

/** A finished call's `tool_end`: ok or failed, its output, and the files it changed. */
function toolEnd(
  update: Pick<ToolCallUpdate, "toolCallId" | "status" | "content" | "rawOutput">,
  cwd: string,
): EngineEvent {
  const end: Extract<EngineEvent, { type: "tool_end" }> = {
    type: "tool_end",
    callId: update.toolCallId,
    ok: update.status === "completed",
    output: toolOutputText(update),
  }

  const diffs = diffsOf(update.content, cwd)

  if (diffs.length > 0) end.diffs = diffs

  return end
}

/**
 * How each CLI names a call to Kriyabot's own tools (the `kriyabot` MCP server): Codex
 * `mcp.kriyabot.<tool>`, Claude Code `mcp__kriyabot__<tool>`. The gateway logs and gates those calls
 * itself, so the CLI's chip and permission ask for them would be duplicates.
 */
const GATEWAY_TOOL_PREFIXES = ["mcp.kriyabot.", "mcp__kriyabot__"]

/** Whether a CLI tool call (by its title) is a call to Kriyabot's own tools through the gateway. */
export function isGatewayToolCall(title: string): boolean {
  return GATEWAY_TOOL_PREFIXES.some((prefix) => title.startsWith(prefix))
}

/**
 * Codex's own review of a step in its Auto review mode ("Guardian Review"): bookkeeping, not
 * work, so it gets no row. A step it refuses still shows as that step failing.
 */
const CLI_REVIEW_TITLES = new Set(["Guardian Review"])

/**
 * What Claude Code's ACP adapter puts in an update's `_meta`: the tool behind a call (`Agent`,
 * `Bash`, …) and, on a subagent's own reports, the call id of the Agent or Task call that started
 * it. Codex's adapter names no parent unless the client takes native subagent sessions, which we
 * don't.
 */
const ClaudeCodeMeta = z.object({
  claudeCode: z.object({
    toolName: z.string().optional(),
    parentToolUseId: z.string().optional(),
  }),
})

type ClaudeCodeFields = z.infer<typeof ClaudeCodeMeta>["claudeCode"]

/** The `_meta.claudeCode` fields of an update, or none. */
function claudeCodeMeta(meta: unknown): ClaudeCodeFields {
  return ClaudeCodeMeta.safeParse(meta).data?.claudeCode ?? {}
}

/** The call that started the subagent an update came from; null for the main agent's own. */
export function parentCallOf(meta: unknown): string | null {
  return claudeCodeMeta(meta).parentToolUseId ?? null
}

/** Claude Code's tools that start a subagent. */
const CLAUDE_SUBAGENT_TOOLS = new Set(["Agent", "Task"])

/** Codex's call that starts a subagent (its title is the collaboration tool's name). */
const CODEX_SPAWN = "spawnAgent"

const TASK_LIMIT = 120

const SubagentInput = z.object({
  description: z.string().optional(),
  prompt: z.string().optional(),
})

/** `text`'s first line, trimmed and capped. */
function firstLine(text: string): string {
  const line = text.trim().split("\n")[0]?.trim() ?? ""

  return line.length > TASK_LIMIT ? `${line.slice(0, TASK_LIMIT)}…` : line
}

/** The fields of a `tool_call` or `tool_call_update` that tell a subagent call. */
type CallFacts = Pick<ToolCallUpdate, "toolCallId" | "rawInput" | "_meta"> & { title: string }

/**
 * The task of a call that starts a CLI subagent (Claude Code's Agent or Task, Codex's
 * `spawnAgent`), or null for any other call. Empty until the CLI has streamed the call's input.
 */
export function subagentTask(call: Omit<CallFacts, "toolCallId">): string | null {
  const { toolName } = claudeCodeMeta(call._meta)
  const claude = !isUndefined(toolName) && CLAUDE_SUBAGENT_TOOLS.has(toolName)

  return claude || call.title === CODEX_SPAWN ? taskOf(call) : null
}

/**
 * A subagent call's task: Claude Code's description (also its title once streamed), else the
 * first line of the prompt (Codex). A bare tool name or Codex's tool name is no task.
 */
function taskOf(call: Omit<CallFacts, "toolCallId">): string {
  const input = SubagentInput.safeParse(call.rawInput).data ?? {}
  const bare = CLAUDE_SUBAGENT_TOOLS.has(call.title) || call.title === CODEX_SPAWN
  const title = bare ? "" : call.title

  return firstLine(input.description || title || input.prompt || "")
}

/** The CLI's advertised commands as the composer lists them, without a leading `/`. */
export function cliCommands(commands: readonly AvailableCommand[]): CliCommand[] {
  return commands.flatMap((command) => {
    const name = command.name.replace(/^\//, "").trim()

    if (!name) return []

    const out: CliCommand = { name, description: command.description }

    if (command.input?.hint) out.hint = command.input.hint

    return [out]
  })
}

/**
 * What one turn remembers across its `session/update`s: `hidden` holds the ids of gateway calls
 * (their later updates have no title); `subagents` each subagent call's task as last reported.
 */
export interface UpdateState {
  hidden: Set<string>
  subagents: Map<string, string>
}

/** A fresh `UpdateState` for a turn. */
export function updateState(): UpdateState {
  return { hidden: new Set(), subagents: new Map() }
}

/** A `subagent` event when `call` starts a subagent whose task is new or newly named. */
function subagentEvents(call: CallFacts, state: UpdateState): EngineEvent[] {
  const known = state.subagents.get(call.toolCallId)

  // Later updates may leave out the `_meta` that marked the call; it is known by its id then.
  const task = isUndefined(known) ? subagentTask(call) : taskOf(call)

  if (task === null || task === known) return []

  // A later update without the input keeps the task already named.
  if (!isUndefined(known) && !task) return []

  state.subagents.set(call.toolCallId, task)

  return [{ type: "subagent", callId: call.toolCallId, task }]
}

/**
 * One `session/update` → zero or more engine events. Modes are dropped. A subagent's own words are
 * dropped too: its report reaches the chat as its call's result.
 */
export function eventsFromUpdate(
  update: SessionUpdate,
  state: UpdateState = updateState(),
  cwd = "",
): EngineEvent[] {
  const { hidden } = state

  switch (update.sessionUpdate) {
    case "available_commands_update": {
      return [{ type: "commands", commands: cliCommands(update.availableCommands) }]
    }

    case "agent_message_chunk": {
      if (parentCallOf(update._meta) !== null) return []

      const text = withoutCliNotices(blockText(update.content))

      return text ? [{ type: "text", delta: text }] : []
    }

    case "agent_thought_chunk": {
      if (parentCallOf(update._meta) !== null) return []

      const text = blockText(update.content)

      return text ? [{ type: "reasoning", delta: text }] : []
    }

    case "tool_call": {
      if (isGatewayToolCall(update.title) || CLI_REVIEW_TITLES.has(update.title)) {
        hidden.add(update.toolCallId)

        return []
      }

      const start: Extract<EngineEvent, { type: "tool_start" }> = {
        type: "tool_start",
        callId: update.toolCallId,
        name: update.title,
        input: toJsonValue(update.rawInput ?? {}),
      }

      if (update.kind) start.kind = update.kind

      const diffs = diffsOf(update.content, cwd)

      if (diffs.length > 0) start.diffs = diffs

      const parent = parentCallOf(update._meta)

      if (parent !== null) start.parentCallId = parent

      const opened = [start, ...subagentEvents(update, state)]

      if (update.status !== "completed" && update.status !== "failed") return opened

      return [...opened, toolEnd(update, cwd)]
    }

    case "plan": {
      return [
        {
          type: "plan",
          entries: update.entries.map((entry) => ({
            content: entry.content,
            status: entry.status,
          })),
        },
      ]
    }

    case "usage_update": {
      return update.size > 0
        ? [
            {
              type: "context",
              used: Math.max(0, Math.round(update.used)),
              size: Math.round(update.size),
            },
          ]
        : []
    }

    case "tool_call_update": {
      if (hidden.has(update.toolCallId)) return []

      // A subagent call's streamed input names its task.
      const named = state.subagents.has(update.toolCallId)
        ? subagentEvents({ ...update, title: update.title ?? "" }, state)
        : []

      if (update.status !== "completed" && update.status !== "failed") return named

      return [...named, toolEnd(update, cwd)]
    }

    default: {
      return []
    }
  }
}

/** What the CLI wants to do, as our approval flow sees it. */
export interface PermissionAsk {
  callId: string
  title: string
  kind: ToolKind
  input: unknown
  /**
   * Exactly what is asked for (`cliScope`: the command, the file, else the title), so "Always
   * allow" saves a rule for that and nothing wider.
   */
  scope: string
  /** The files it would change, when the CLI sends them with the ask. */
  diffs: FileDiff[]
  /** The call that started the CLI subagent whose step this is; null for the main agent's own. */
  parentCallId: string | null
}

/** The ask as our approval flow sees it; `cwd` makes file scopes relative to the bot's folder. */
export function permissionAsk(request: RequestPermissionRequest, cwd: string): PermissionAsk {
  const title = request.toolCall.title ?? "a tool"
  const kind = request.toolCall.kind ?? "other"
  const input = request.toolCall.rawInput ?? {}
  const location = request.toolCall.locations?.[0]?.path ?? null

  return {
    callId: request.toolCall.toolCallId,
    title,
    kind,
    input,
    scope: cliScope({ kind, title, rawInput: input, location, cwd }),
    diffs: diffsOf(request.toolCall.content, cwd),
    parentCallId: parentCallOf(request.toolCall._meta),
  }
}

/** ACP tool kinds → our effects, so `decide()` treats CLI tools like any other. */
export const EFFECT_OF_KIND: Readonly<Record<ToolKind, ToolEffect>> = {
  read: "read",
  search: "read",
  think: "read",
  fetch: "read",
  switch_mode: "read",
  edit: "write",
  move: "write",
  other: "write",
  execute: "destructive",
  delete: "destructive",
}

/** Our decision → the CLI's option. Allow picks a one-time allow; anything else rejects. */
export function permissionResponse(
  options: readonly PermissionOption[],
  allow: boolean,
): RequestPermissionResponse {
  const wanted = allow ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"]

  const option = wanted
    .map((kind) => options.find((candidate) => candidate.kind === kind))
    .find(Boolean)

  return option
    ? { outcome: { outcome: "selected", optionId: option.optionId } }
    : { outcome: { outcome: "cancelled" } }
}

/** JSON-RPC "resource not found": ACP's answer for an unknown session. */
const RESOURCE_NOT_FOUND = -32002

const SESSION_GONE =
  /session[^.]*(not found|does not exist|unknown|expired)|no such (session|thread)|no rollout found|thread[^.]*not found/i

/**
 * Whether reopening a session failed because the CLI no longer has it (a new container, a
 * cleared history): only then is a new session with a replayed transcript the right move. A
 * timeout, a crash or a sign-in problem fails the turn instead.
 */
export function isSessionGone(cause: unknown): boolean {
  if (hasKey(cause, "code") && cause.code === RESOURCE_NOT_FOUND) return true

  return SESSION_GONE.test(errorMessage(cause, ""))
}

const AUTH_FAILURE =
  /\b(401|403)\b|unauthori[sz]ed|invalid[_ ]?grant|token (has )?expired|refresh token|not logged in|log ?in again|authentication/i

/** A CLI failure that means the user's login is no longer valid: reconnect, don't retry. */
export function isAuthFailure(message: string): boolean {
  return AUTH_FAILURE.test(message)
}
