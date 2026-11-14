import type {
  ContentBlock,
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
  ToolCallUpdate,
  ToolKind,
} from "@agentclientprotocol/sdk"
import { type EngineEvent, type FileDiff, MAX_DIFF_TEXT } from "@kriyabot/protocol/engine-event"
import { toJsonValue } from "@kriyabot/protocol/json"
import type { ToolEffect } from "@kriyabot/protocol/tool-catalog"
import { errorMessage } from "@kriyabot/shared/errors"
import { hasKey, isString, isUndefined } from "@kriyabot/shared/guards"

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
 * One `session/update` → zero or more log events. Plans, modes and usage are dropped for now.
 * `hidden` carries the ids of gateway calls across updates of one turn (their updates have no title).
 */
export function eventsFromUpdate(
  update: SessionUpdate,
  hidden: Set<string> = new Set(),
  cwd = "",
): EngineEvent[] {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      const text = withoutCliNotices(blockText(update.content))

      return text ? [{ type: "text", delta: text }] : []
    }

    case "agent_thought_chunk": {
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

      if (update.status !== "completed" && update.status !== "failed") return [start]

      return [start, toolEnd(update, cwd)]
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

      if (update.status !== "completed" && update.status !== "failed") return []

      return [toolEnd(update, cwd)]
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
