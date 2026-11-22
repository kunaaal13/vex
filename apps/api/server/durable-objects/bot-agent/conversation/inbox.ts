import { parseBotAgentName } from "@vex/core/auth/access"
import { toolLabel } from "@vex/core/connectors/mcp/catalog"
import { type InboxItem, MarkSeenInput } from "@vex/core/inbox/schema"
import { CONNECT_APP } from "@vex/core/plugins/schema"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { inboxItems, markSeen } from "@vex/server/inbox/bot-projection"
import { getAgentByName } from "agents/routing"

import { INBOX_PUSH_MS } from "../constants"
import type { BotHost } from "../host"

/** The bot's Inbox items, pushed to the UserHub in small batches. */

const cardText = (action: string, detail: string) =>
  action === ASK_USER.name || action === CONNECT_APP.name
    ? detail
    : `Wants to use ${toolLabel(action)}`

/** What this bot puts in the user's inbox. DO RPC from the UserHub. */
export function botInboxItems(host: BotHost): InboxItem[] {
  return inboxItems(host.storage, botIdOf(host), cardText)
}

/** The user read a chat up to `seq`; its replies so far leave the inbox. */
export function markChatSeen(host: BotHost, input: MarkSeenInput): void {
  const { threadId, seq } = MarkSeenInput.parse(input)

  markSeen(host.storage, threadId, seq)
  pushInbox(host)
}

/** Sends this bot's inbox to the UserHub soon; changes close together go as one push. */
export function pushInbox(host: BotHost): void {
  if (host.state.inboxTimer) return

  host.state.inboxTimer = setTimeout(() => {
    host.state.inboxTimer = null

    const owner = parseBotAgentName(host.name)

    if (!owner) return

    host.waitUntil(
      getAgentByName(host.env.USER_HUB, owner.userId)
        .then((hub) =>
          hub.setBotInbox(owner.botId, inboxItems(host.storage, owner.botId, cardText)),
        )
        .catch(() => undefined),
    )
  }, INBOX_PUSH_MS)
}

export function botIdOf(host: BotHost): number {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  return owner.botId
}
