import { parseBotAgentName } from "@vex/core/auth/access"
import { DESK_POST } from "@vex/core/chat/desk-tools"
import type { PostDeskCardInput } from "@vex/core/protocol/desk"
import { decide } from "@vex/core/rules/decide"
import { rulesOf } from "@vex/server/chat/event-store"
import { getAgentByName } from "agents"

import type { BotHost } from "./host"

/** Cards the BotAgent posts for the bot (a background reply's fallback, a failed routine run). */

/** Whether the bot called `desk_post` in this turn, so its own card stands. */
export function deskPostedIn(host: BotHost, turnId: number): boolean {
  const [row] = host.sql<{ posted: number }>`SELECT EXISTS (
      SELECT 1 FROM events WHERE turn_id = ${turnId} AND type = 'tool_start'
        AND json_extract(payload, '$.name') = ${DESK_POST.name}) AS posted`

  return row?.posted === 1
}

/** Whether this bot's rules let `desk_post` run in a background turn. */
export function deskAllowed(host: BotHost): boolean {
  return decide(rulesOf(host.storage), DESK_POST, { background: true }) === "allow"
}

/**
 * Puts a card on the user's Desk for this bot's turn. `callId` makes it one card per turn and kind,
 * so a repeat adds nothing; past the daily cap it is left out. Never throws.
 */
export async function postBotCard(
  host: BotHost,
  post: { threadId: number; turnId: number; callId: string; card: PostDeskCardInput },
): Promise<void> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

  await hub.botDeskPost({ botId: owner.botId, ...post }).catch(() => undefined)
}
