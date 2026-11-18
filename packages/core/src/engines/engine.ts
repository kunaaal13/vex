import type { LoadedAttachment } from "@vex/core/attachments/content"
import type { HtmlView } from "@vex/core/attachments/html-view-schema"
import type { AttachmentRef } from "@vex/core/attachments/schema"
import type {
  QuickReplies,
  Reaction,
  ShowBlocks,
  SkillSuggestion,
} from "@vex/core/chat/reply-blocks"
import type { EngineEvent, RoleChange } from "@vex/core/engines/events"
import type { ToolDef } from "@vex/core/tools/schema"
import type { JsonValue } from "@vex/core/utils/json"

import type { TurnInput } from "../chat/turn-input"

/** One tool call as the engine hands it over; the caller logs, gates and runs it. */
export interface ToolCallRequest {
  callId: string
  name: string
  input: JsonValue
}

/**
 * What the model sees back from a tool call; `files` are ones it shared with the user, `view` the
 * HTML view it rendered, and `blocks`, `replies` and `skill` what `show`, `suggest_replies` and
 * `skill_suggest` put under the call or the turn.
 */
export interface ToolCallOutcome {
  ok: boolean
  output: string
  files?: AttachmentRef[]
  view?: HtmlView
  blocks?: ShowBlocks
  replies?: QuickReplies
  skill?: SkillSuggestion
  reaction?: Reaction
  roleChange?: RoleChange
}

/** One turn asked of an engine. */
export interface EngineRequest {
  model: string
  input: TurnInput
  /** The user's own key, when the engine's profile names a `keyProvider`. Never logged. */
  apiKey?: string
  /** The custom engine's pinned URL: the only engine that carries one, and its key goes nowhere else. */
  baseUrl?: string
  /** Opaque conversation id used by providers that require session affinity. */
  sessionId?: string
  /** Default model stored with an account-specific engine connection. */
  defaultModel?: string
  /** The user’s Cloudflare AI Gateway for REST requests made with their token. */
  cloudflareGatewayId?: string
  signal?: AbortSignal
  /** Tags the request in AI Gateway logs (userId, botId, turnId). */
  metadata?: Record<string, string>
  /** Tools the model may call this turn, and how to run one. Both or neither. */
  tools?: readonly ToolDef[]
  runTool?: (call: ToolCallRequest) => Promise<ToolCallOutcome>
  /** The turn's attachments, loaded by id (`loadAttachments`); refs missing here become notes. */
  attachments?: ReadonlyMap<string, LoadedAttachment>
  /** The user is watching: keep the turn to the time budget (`turn-budget`). */
  budget?: boolean
}

/** The most model ↔ tool round trips one turn may take. */
export const MAX_STEPS = 40

/**
 * A turn's events, in order. A well-behaved stream ends with exactly one `done` or `error`;
 * callers still guard against a stream that stops without either.
 */
export type EngineStream = AsyncIterable<EngineEvent>
