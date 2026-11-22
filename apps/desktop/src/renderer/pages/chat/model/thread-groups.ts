import type { ThreadSummary } from "@vex/core/chat/schema"

/**
 * Chats Vex opens itself, named "<Kind> · <name>": a tag instead of the prefix. A side chat
 * (`/btw`) is tagged too.
 */
export type ChatKind = "MCP" | "Room" | "Routine" | "Side chat"

/** A chat title split into its kind tag (null for an ordinary chat) and the name shown. */
export interface ThreadTitle {
  kind: ChatKind | null
  title: string
}

const KIND_PREFIX = /^(MCP|Room|Routine) · (.+)$/

/** A chat's name, or "Untitled chat" while it has none. */
export function titleOf(thread: ThreadSummary): string {
  return thread.title ?? "Untitled chat"
}

/** A chat title split into its kind tag (null for an ordinary chat) and the name shown. */
export function describeThread(thread: ThreadSummary): ThreadTitle {
  const title = titleOf(thread)

  if (thread.side) return { kind: "Side chat", title }

  const match = KIND_PREFIX.exec(title)
  const kind = match?.[1]
  const name = match?.[2]

  if (!name || (kind !== "MCP" && kind !== "Room" && kind !== "Routine")) {
    return { kind: null, title }
  }

  return { kind, title: name }
}

const DAY = 24 * 60 * 60 * 1000

/** Chats grouped by their last activity: Today, Yesterday, This week, Older (empty groups left out). */
export function groupByAge(threads: readonly ThreadSummary[], now: number) {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)

  const buckets: { title: string; from: number; threads: ThreadSummary[] }[] = [
    { title: "Today", from: startOfToday, threads: [] },
    { title: "Yesterday", from: startOfToday - DAY, threads: [] },
    { title: "This week", from: startOfToday - 7 * DAY, threads: [] },
    { title: "Older", from: Number.NEGATIVE_INFINITY, threads: [] },
  ]

  for (const thread of threads) {
    buckets.find((bucket) => thread.lastAt >= bucket.from)?.threads.push(thread)
  }

  return buckets.filter((bucket) => bucket.threads.length > 0)
}
