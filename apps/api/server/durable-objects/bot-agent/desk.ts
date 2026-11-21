import { parseBotAgentName } from "@vex/core/auth/access"
import type { PostDeskCardInput } from "@vex/core/desk/schema"
import { DESK_POST } from "@vex/core/desk/tools"
import { getAgentByName } from "agents"

import type { BotHost } from "./host"

/** Cards the BotAgent posts for the bot (a background reply's fallback, a failed routine run). */

/** Whether the bot posted a card in this turn, so a failed call leaves the fallback available. */
export function deskPostedIn(host: BotHost, threadId: number, turnId: number): boolean {
  const [row] = host.sql<{ posted: number }>`SELECT EXISTS (
      SELECT 1 FROM events AS started
      JOIN events AS finished ON finished.thread_id = started.thread_id
        AND finished.turn_id = started.turn_id
        AND finished.type = 'tool_end'
        AND json_extract(finished.payload, '$.callId') = json_extract(started.payload, '$.callId')
      WHERE started.thread_id = ${threadId} AND started.turn_id = ${turnId}
        AND started.type = 'tool_start'
        AND json_extract(started.payload, '$.name') = ${DESK_POST.name}
        AND json_extract(finished.payload, '$.ok') = 1) AS posted`

  return row?.posted === 1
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

  // Resolving the hub can fail too, and a caller logs its run after this whatever happens here.
  try {
    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

    await hub.botDeskPost({ botId: owner.botId, ...post })
  } catch {
    console.warn("Could not post a Desk card for this bot.")
  }
}
