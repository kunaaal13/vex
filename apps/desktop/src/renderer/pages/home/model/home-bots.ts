import type { Bot } from "@vex/core/protocol/hub-socket"
import type { InboxItem } from "@vex/core/protocol/inbox"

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
