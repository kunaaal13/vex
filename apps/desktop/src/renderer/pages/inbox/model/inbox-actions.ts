import type { InboxAction, InboxEntry } from "@vex/core/protocol/inbox"

/** One row action: what the user did to which chat's inbox entry. */
export interface InboxChange {
  entry: InboxEntry
  action: InboxAction
}

/** "Sat 8:00 AM": when a snooze ends, in the user's locale. */
export const wakeTime = (at: number) =>
  new Date(at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })

/** What the Undo toast says after each action. */
export function actionTitle(action: InboxAction): string {
  if (action.type === "pin") return "Pinned"

  if (action.type === "unpin") return "Unpinned"

  if (action.type === "snooze") return `Snoozed until ${wakeTime(action.until)}`

  return "Marked done"
}

/** The cached inbox as it looks once the change lands: done and snoozed chats leave the list. */
export function applyInboxChange(
  items: InboxEntry[] | undefined,
  { entry, action }: InboxChange,
): InboxEntry[] | undefined {
  const same = (item: InboxEntry) => item.botId === entry.botId && item.threadId === entry.threadId

  if (action.type === "done" || action.type === "snooze") {
    return items?.filter((item) => !same(item))
  }

  const pinned = action.type === "pin"

  return items?.map((item) => (same(item) ? { ...item, pinned } : item))
}
