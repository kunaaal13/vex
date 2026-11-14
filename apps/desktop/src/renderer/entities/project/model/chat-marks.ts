import { needsYou } from "@kriyabot/chat/inbox"
import type { InboxItem } from "@kriyabot/protocol/inbox"
import type { ProjectChat } from "@kriyabot/protocol/projects"

/** Whether a project chat is writing a reply now, and whether it waits on the user. */
export interface ChatMarks {
  running: boolean
  waiting: boolean
}

/** When each list was last read, epoch ms: the polled project chats and the pushed Inbox. */
export interface MarksFreshness {
  chatsAt: number
  inboxAt: number
}

/**
 * A project chat's live marks. The Inbox is pushed on every turn start, end and card, so its
 * items for the chat win; the polled `running` / `waiting` flags only count while they are newer
 * than the last Inbox push (a chat the Inbox hides, such as a snoozed one, then shows neither).
 */
export function chatMarks(
  chat: Pick<ProjectChat, "botId" | "threadId" | "running" | "waiting">,
  inbox: readonly InboxItem[],
  freshness: MarksFreshness,
): ChatMarks {
  const polled = freshness.chatsAt > freshness.inboxAt
  let working = false
  let asks = false

  for (const item of inbox) {
    if (item.botId !== chat.botId || item.threadId !== chat.threadId) continue

    if (item.kind === "working") working = true

    if (needsYou(item.kind)) asks = true
  }

  return {
    running: working || (polled && chat.running),
    waiting: asks || (polled && chat.waiting),
  }
}
