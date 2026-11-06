import { z } from "zod"

/** What every engine (API or CLI) emits during a turn. The `type` values are also event-log types. */

export const TextEvent = z.object({ type: z.literal("text"), delta: z.string() })

export const ReasoningEvent = z.object({ type: z.literal("reasoning"), delta: z.string() })

export const ToolStartEvent = z.object({
  type: z.literal("tool_start"),
  callId: z.string(),
  name: z.string(),
  input: z.unknown(),
})

export const ToolEndEvent = z.object({
  type: z.literal("tool_end"),
  callId: z.string(),
  output: z.unknown(),
  ok: z.boolean(),
})

export const ApprovalEvent = z.object({
  type: z.literal("approval"),
  cardId: z.string(),
  action: z.string(),
  detail: z.string(),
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
  TurnDoneEvent,
  TurnErrorEvent,
])

export type EngineEvent = z.infer<typeof EngineEvent>
