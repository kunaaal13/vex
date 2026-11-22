import type { Bot } from "@vex/core/bots/schema"
import type { BotStatus } from "@vex/core/inbox/inbox"
import type { InboxItem, InboxKind } from "@vex/core/inbox/schema"

import { botRoster } from "@/entities/bot"

/** Pinned bots first, then visible bots ordered by their latest current Inbox item. */
export function homeBots(bots: readonly Bot[], inbox: readonly InboxItem[]): Bot[] {
  const roster = botRoster(bots)
  const latestInboxItem = new Map<number, number>()

  for (const item of inbox) {
    const previous = latestInboxItem.get(item.botId) ?? 0

    latestInboxItem.set(item.botId, Math.max(previous, item.at))
  }

  const visible = [...roster.main, ...roster.sections.flatMap((section) => section.bots)]
  const ordered = visible.toSorted(
    (a, b) => (latestInboxItem.get(b.id) ?? 0) - (latestInboxItem.get(a.id) ?? 0),
  )

  return [...roster.pinned, ...ordered]
}

interface ConversationState {
  priority: number
  status: NonNullable<BotStatus> | "failed"
  label: string
}

const CONVERSATION_STATE = {
  card: { priority: 0, status: "waiting", label: "Needs you" },
  limit: { priority: 0, status: "waiting", label: "Needs you" },
  routine: { priority: 0, status: "waiting", label: "Needs you" },
  working: { priority: 1, status: "working", label: "Working" },
  failed: { priority: 2, status: "failed", label: "Reply failed" },
  unread: { priority: 3, status: "unread", label: "New reply" },
} satisfies Record<InboxKind, ConversationState>

/** One selected conversation supplies the destination, preview and status together. */
export interface HomeConversation {
  item: InboxItem
  status: NonNullable<BotStatus> | "failed"
  label: string
}

/** Attention precedes work, failures and replies; newest wins within each priority. */
export function homeConversation(
  botId: number,
  inbox: readonly InboxItem[],
): HomeConversation | null {
  const selected = inbox
    .filter((item) => item.botId === botId)
    .toSorted(
      (a, b) =>
        CONVERSATION_STATE[a.kind].priority - CONVERSATION_STATE[b.kind].priority ||
        b.at - a.at ||
        a.threadId - b.threadId ||
        a.kind.localeCompare(b.kind) ||
        a.text.localeCompare(b.text) ||
        a.threadTitle.localeCompare(b.threadTitle),
    )[0]

  if (!selected) return null

  const state = CONVERSATION_STATE[selected.kind]

  return { item: selected, status: state.status, label: state.label }
}

/** A compact age for the activity timestamp; the time element also carries the exact date. */
export function homeActivityTime(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)

  if (minutes < 1) return "Now"

  if (minutes < 60) return `${minutes}m`

  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`

  return `${Math.floor(minutes / 1440)}d`
}
