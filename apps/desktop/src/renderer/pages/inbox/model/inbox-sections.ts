import { groupInbox, needsYou } from "@vex/core/chat/inbox"
import type { InboxEntry } from "@vex/core/protocol/inbox"

/** Split attention items from the other groups, so pinned attention items appear only once. */
export function inboxSections(items: readonly InboxEntry[]) {
  return {
    asks: items.filter((item) => needsYou(item.kind)),
    sections: groupInbox(items.filter((item) => !needsYou(item.kind))),
  }
}

/** Sources needed to truthfully count each filter or show its empty state. */
export function inboxFilterReady(
  filter: "all" | "needs" | "working" | "replies" | "commitments",
  ready: { inbox: boolean; desk: boolean; commitments: boolean },
): boolean {
  if (filter === "commitments") return ready.commitments

  if (filter === "working" || filter === "replies") return ready.inbox

  return ready.inbox && ready.desk && ready.commitments
}

/** Keep a mounted section when a refresh fails if it still has its last snapshot. */
export function inboxSourceAvailable(hasData: boolean, hasError: boolean): boolean {
  return hasData || !hasError
}
