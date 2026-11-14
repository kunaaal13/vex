import type { LogEvent } from "@kriyabot/protocol/event-log"
import {
  type InboxCard,
  InboxChoices,
  type InboxEntry,
  type InboxItem,
  type InboxKind,
} from "@kriyabot/protocol/inbox"
import { isUndefined } from "@kriyabot/shared/guards"
import { clip } from "@kriyabot/shared/text"

/** Inbox sections in the order the page shows them. Pure. */
export const INBOX_SECTIONS: readonly { title: string; kinds: readonly InboxKind[] }[] = [
  { title: "Needs you", kinds: ["card", "limit", "routine"] },
  { title: "Working", kinds: ["working"] },
  { title: "New replies", kinds: ["unread"] },
  { title: "Failed", kinds: ["failed"] },
]

const NEEDS_YOU = new Set<InboxKind>(["card", "limit", "routine"])

/** Whether items of this kind wait on the user (an approval card, a usage limit, a paused routine). */
export const needsYou = (kind: InboxKind): boolean => NEEDS_YOU.has(kind)

const newestFirst = (a: InboxItem, b: InboxItem) => b.at - a.at

/** Items in sections, newest first within each: pinned chats on top, then `INBOX_SECTIONS`; empty sections dropped. */
export function groupInbox(items: readonly InboxEntry[]) {
  const pinned = {
    title: "Pinned",
    items: items.filter((item) => item.pinned).toSorted(newestFirst),
  }

  const rest = INBOX_SECTIONS.map((section) => ({
    title: section.title,
    items: items
      .filter((item) => !item.pinned && section.kinds.includes(item.kind))
      .toSorted(newestFirst),
  }))

  return [pinned, ...rest].filter((section) => section.items.length > 0)
}

/** How many items need the user, for the sidebar badge. */
export function needsYouCount(items: readonly InboxItem[]): number {
  return items.filter((item) => NEEDS_YOU.has(item.kind)).length
}

/** One bot's state for its sidebar dot: waiting on the user beats working beats new replies. */
export type BotStatus = "waiting" | "working" | "unread" | null

/** One bot's sidebar dot from the inbox as shown. */
export function botStatus(items: readonly InboxItem[], botId: number): BotStatus {
  const mine = items.filter((item) => item.botId === botId)

  if (mine.some((item) => NEEDS_YOU.has(item.kind))) return "waiting"

  if (mine.some((item) => item.kind === "working")) return "working"

  if (mine.some((item) => item.kind === "unread" || item.kind === "failed")) return "unread"

  return null
}

/**
 * The most characters (as JSON) of a call preview an Inbox card carries. A bigger one (a long
 * diff) is left out, and the card's detail stands in for it.
 */
export const INBOX_PREVIEW_CHARS = 8000

/** The most characters of a card's detail the Inbox carries. */
export const INBOX_DETAIL_CHARS = 1000

/**
 * The card an open approval event stands for in the Inbox, kept small enough to broadcast: a
 * question's choices when its input holds them, and the call's preview when it fits.
 */
export function inboxCard(event: Extract<LogEvent, { type: "approval" }>): InboxCard {
  const card: InboxCard = {
    id: event.cardId,
    action: event.action,
    detail: clip(event.detail, INBOX_DETAIL_CHARS),
  }

  const choices = InboxChoices.safeParse(event.input)

  if (choices.success) card.choices = choices.data

  const preview = event.preview

  if (!isUndefined(preview) && JSON.stringify(preview).length <= INBOX_PREVIEW_CHARS) {
    card.preview = preview
  }

  return card
}

/** The inbox once one card is answered: that card's item leaves, the chat's other items stay. */
export function withoutCard<T extends InboxItem>(items: readonly T[], cardId: string): T[] {
  return items.filter((item) => item.card?.id !== cardId)
}
