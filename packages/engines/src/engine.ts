import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import type { TurnInput } from "@kriyabot/protocol/turn-input"

/** One turn asked of an engine. */
export interface EngineRequest {
  model: string
  input: TurnInput
  /** The user's own key, when the engine's profile names a `keyProvider`. Never logged. */
  apiKey?: string
  signal?: AbortSignal
  /** Tags the request in AI Gateway logs (userId, botId, turnId). */
  metadata?: Record<string, string>
}

/** The bindings engines may use; the Worker's `Env` provides them. */
export interface EngineDeps {
  ai: Ai
  gatewayId?: string
}

/**
 * A turn's events, in order. A well-behaved stream ends with exactly one `done` or `error`;
 * callers still guard against a stream that stops without either.
 */
export type EngineStream = AsyncIterable<EngineEvent>
