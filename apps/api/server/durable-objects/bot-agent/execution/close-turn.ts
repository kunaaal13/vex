import { parseBotAgentName } from "@vex/core/auth/access"
import { type AnalyticsEnv, recordTurnFromLog } from "@vex/server/analytics/store"
import { endTurn } from "@vex/server/chat/thread-store"

import type { BotHost } from "../host"
import type { PendingClosure } from "./turn-finalization"

type TurnHost = Pick<BotHost, "name" | "storage" | "waitUntil"> & { env: AnalyticsEnv }

/** Closes an execution turn in the log before sending its usage snapshot. */
export function closeExecutionTurn(
  host: TurnHost,
  turn: PendingClosure & { threadId: number },
): void {
  endTurn(host.storage, turn.turnId, turn.outcome, turn.endedAt)
  recordClosedTurn(host, turn.threadId, turn.turnId)
}

/** Sends a best-effort snapshot from a closed turn, including CLI turns without token reports. */
export function recordClosedTurn(host: TurnHost, threadId: number, turnId: number): void {
  if (!host.env.ANALYTICS_DATABASE_URL?.trim()) return

  const owner = parseBotAgentName(host.name)

  if (!owner) return

  host.waitUntil(recordTurnFromLog(host.env, host.storage, { ...owner, threadId, turnId }))
}
