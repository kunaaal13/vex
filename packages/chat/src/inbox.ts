import type { InboxEntry, InboxItem, InboxKind } from "@kriyabot/protocol/inbox"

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
