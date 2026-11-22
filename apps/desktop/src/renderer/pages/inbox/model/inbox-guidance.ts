import type { InboxEntry, InboxKind } from "@vex/core/inbox/schema"
import { ASK_USER } from "@vex/core/tools/ask-user"

interface InboxGuidance {
  reason: string
  next: string
}

const GUIDANCE = {
  card: { reason: "Response needed", next: "Open chat to respond" },
  limit: { reason: "Usage limit", next: "Open chat for options" },
  routine: { reason: "Routine paused", next: "Open chat to review" },
  working: { reason: "Working", next: "Open chat for progress" },
  unread: { reason: "New reply", next: "Read reply" },
  failed: { reason: "Reply failed", next: "Open chat for recovery" },
} satisfies Record<InboxKind, InboxGuidance>

/** State and safe next step; only questions can be answered directly in the Inbox. */
export function inboxGuidance(item: InboxEntry): InboxGuidance {
  if (item.kind === "card" && item.card?.action === ASK_USER.name) {
    return { reason: "Question for you", next: "Answer below or open chat" }
  }

  return GUIDANCE[item.kind]
}
