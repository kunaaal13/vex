import { fallbackReason } from "@vex/core/chat/engine-fallback"
import {
  classifyUserError,
  type FailedEngine,
  isEdgeBlocked,
  type UserError,
} from "@vex/core/chat/user-errors"
import { usageLimitIn } from "@vex/core/engines/usage-limits"
import type { EngineFailureReason } from "@vex/core/protocol/engine-status"

type FailurePresentation =
  | { kind: "limit"; limit: NonNullable<ReturnType<typeof usageLimitIn>> }
  | { kind: "edge" }
  | { kind: "error"; error: UserError }

/** Internal attempt decisions; terminal presentation and fallback intentionally have different precedence. */
export interface AttemptFailure {
  presentation: FailurePresentation
  fallback: EngineFailureReason | null
}

/** Classifies one failed attempt without changing its adapter's logging or retry effects. */
export function classifyAttemptFailure(
  raw: string,
  engine: FailedEngine,
  now: number,
): AttemptFailure {
  const limit = usageLimitIn(raw, now)
  const error = classifyUserError(raw, engine)
  const edge = isEdgeBlocked(raw)
  const fallback = edge ? null : fallbackReason(raw, error.kind, limit !== null)

  if (limit) return { presentation: { kind: "limit", limit }, fallback }

  if (edge) return { presentation: { kind: "edge" }, fallback }

  return { presentation: { kind: "error", error }, fallback }
}
