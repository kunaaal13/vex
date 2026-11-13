import { z } from "zod"

import { AttachmentRef } from "./attachments"
import { HtmlView } from "./html-view"
import { JsonValue } from "./json"

/** What every engine (API or CLI) emits during a turn. The `type` values are also event-log types. */

export const TextEvent = z.object({ type: z.literal("text"), delta: z.string() })

export const ReasoningEvent = z.object({ type: z.literal("reasoning"), delta: z.string() })

export const ToolStartEvent = z.object({
  type: z.literal("tool_start"),
  callId: z.string(),
  name: z.string(),
  input: JsonValue,
})

export const ToolEndEvent = z.object({
  type: z.literal("tool_end"),
  callId: z.string(),
  output: JsonValue,
  ok: z.boolean(),
  /** Files the call shared with the user (`file_create`), stored in R2 like uploads. */
  files: z.array(AttachmentRef).optional(),
  /** The view the call rendered (`render_html`), shown sandboxed under it. */
  view: HtmlView.optional(),
})

export const ApprovalEvent = z.object({
  type: z.literal("approval"),
  cardId: z.string(),
  action: z.string(),
  detail: z.string(),
  /** The call's arguments, for cards that draw a preview of them (Karta's plans). */
  input: JsonValue.optional(),
  /**
   * How many times in a row the user allowed this tool before (since their last denial), so the
   * card can suggest Always allow. Absent on older events and on handoff cards.
   */
  allowedBefore: z.int().nonnegative().optional(),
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

/** Turn finished. `resumeCursor` is the CLI's own session id, when the engine has one. */
export const TurnDoneEvent = z.object({
  type: z.literal("done"),
  resumeCursor: z.string().optional(),
})

/** Turn failed; the turn ends after this event. */
export const TurnErrorEvent = z.object({ type: z.literal("error"), message: z.string() })

export const EngineEvent = z.discriminatedUnion("type", [
  TextEvent,
  ReasoningEvent,
  ToolStartEvent,
  ToolEndEvent,
  ApprovalEvent,
  QuestionEvent,
  UsageEvent,
  PlanEvent,
  ContextEvent,
  TurnDoneEvent,
  TurnErrorEvent,
])

export type EngineEvent = z.infer<typeof EngineEvent>
