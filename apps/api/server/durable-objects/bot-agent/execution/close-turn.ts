import { parseBotAgentName } from "@vex/core/auth/access"
import { type PosthogEnv, posthogEnabled, trackClosedTurn } from "@vex/server/analytics/posthog"
import { type AnalyticsEnv, recordTurnFromLog } from "@vex/server/analytics/store"
import { endTurn } from "@vex/server/chat/thread-store"
import { TurnRow } from "@vex/server/database/bot-agent"

import type { BotHost } from "../host"
import type { PendingClosure } from "./turn-finalization"

type TurnHost = Pick<BotHost, "name" | "storage" | "waitUntil"> & { env: AnalyticsEnv & PosthogEnv }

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
  const ledgerEnabled = Boolean(host.env.ANALYTICS_DATABASE_URL?.trim())
  const productAnalyticsEnabled = posthogEnabled(host.env)

  if (!ledgerEnabled && !productAnalyticsEnabled) return

  const owner = parseBotAgentName(host.name)

  if (!owner) return

  if (ledgerEnabled) {
    host.waitUntil(recordTurnFromLog(host.env, host.storage, { ...owner, threadId, turnId }))
  }

  if (productAnalyticsEnabled) {
    host.waitUntil(sendClosedTurn(host, { ...owner, threadId, turnId }))
  }
}

async function sendClosedTurn(
  host: TurnHost,
  ids: { userId: string; botId: number; threadId: number; turnId: number },
): Promise<void> {
  try {
    const [row] = host.storage.sql.exec(
      "SELECT * FROM turns WHERE id = ? AND thread_id = ?",
      ids.turnId,
      ids.threadId,
    )

    if (!row) return

    const { ended_at: endedAt, started_at: startedAt, outcome } = TurnRow.parse(row)

    if (endedAt === null || outcome === null) return

    await trackClosedTurn(host.env, { ...ids, startedAt, endedAt, outcome })
  } catch {
    console.warn("posthog could not read closed turn")
  }
}
