import { type LinkHealth, linkKeys, type ParsedLink } from "@vex/core/chat/chat-links"
import type { ChatLink, LinkSource } from "@vex/core/chat/links-schema"
import { ChatLinkRow } from "@vex/server/database/bot-agent"

/** A BotAgent's chat links (`chat_links`) and their wake log (`chat_link_wakes`) in its SQLite. */

/** How long a wake is kept: well past the hourly cap's window. */
const WAKE_KEEP_MS = 24 * 60 * 60 * 1000

/** The app's view of a link. */
export function toChatLink(row: ChatLinkRow): ChatLink {
  return {
    kind: row.kind,
    ref: row.ref,
    url: row.url,
    branch: row.branch,
    title: row.title,
    state: row.state,
    ci: row.ci,
    review: row.review,
    source: row.source,
    autoFix: row.auto_fix === 1,
    fixAttempts: row.fix_attempts,
    updatedAt: row.updated_at,
  }
}

/** A link's stored health, for `nextHealth`. */
export function linkHealth(row: ChatLinkRow): LinkHealth {
  return {
    state: row.state,
    title: row.title,
    branch: row.branch,
    ci: row.ci,
    ciSha: row.ci_sha,
    review: row.review,
    fixAttempts: row.fix_attempts,
  }
}

/** The chat's link, or null. */
export function chatLinkOf(storage: DurableObjectStorage, threadId: number): ChatLinkRow | null {
  const [row] = storage.sql.exec("SELECT * FROM chat_links WHERE thread_id = ?", threadId).toArray()

  return row ? ChatLinkRow.parse(row) : null
}

/** Whether the chat still follows the same item and has the same recorded CI head (if any). */
export function chatLinkIdentityMatches(
  storage: DurableObjectStorage,
  threadId: number,
  expected: Pick<ChatLinkRow, "kind" | "ref" | "ci_sha"> | null,
): boolean {
  const current = chatLinkOf(storage, threadId)

  return (
    current?.kind === expected?.kind &&
    current?.ref === expected?.ref &&
    current?.ci_sha === expected?.ci_sha
  )
}

/** Syncs one chat's current link keys after its previous index write (if any) has settled. */
export function syncChatLinkIndex(
  storage: DurableObjectStorage,
  pending: Map<number, Promise<void>>,
  threadId: number,
  resolveWriter: () => Promise<(keys: string[]) => Promise<void>>,
): Promise<void> {
  const previous = pending.get(threadId) ?? Promise.resolve()
  const current = previous
    .catch(() => undefined)
    .then(async () => {
      const write = await resolveWriter()
      const row = chatLinkOf(storage, threadId)

      return write(row ? linkKeys(row) : [])
    })
    .finally(() => {
      if (pending.get(threadId) === current) pending.delete(threadId)
    })

  pending.set(threadId, current)

  return current
}

/** Every link of the bot's chats that are not archived. */
export function chatLinkRows(storage: DurableObjectStorage): ChatLinkRow[] {
  return storage.sql
    .exec(
      `SELECT l.* FROM chat_links l JOIN threads t ON t.id = l.thread_id WHERE t.archived = 0
        ORDER BY l.thread_id`,
    )
    .toArray()
    .map((row) => ChatLinkRow.parse(row))
}

/** Each chat's link by chat id, for the chat list. */
export function chatLinksByThread(storage: DurableObjectStorage): Map<number, ChatLink> {
  return new Map(chatLinkRows(storage).map((row) => [row.thread_id, toChatLink(row)]))
}

/**
 * Links a chat to a pull request or issue, replacing any link it had (health starts over unless
 * it is the same item).
 */
export function saveChatLink(
  storage: DurableObjectStorage,
  threadId: number,
  link: ParsedLink & { branch: string | null; source: LinkSource },
  now: number,
): void {
  const current = chatLinkOf(storage, threadId)

  if (current?.ref === link.ref && current.kind === link.kind) {
    storage.sql.exec(
      `UPDATE chat_links SET url = ?, branch = COALESCE(?, branch), source = ?, updated_at = ?
        WHERE thread_id = ?`,
      link.url,
      link.branch,
      // A link the user made stays theirs when the branch finds the same pull request.
      current.source === "user" ? "user" : link.source,
      now,
      threadId,
    )

    return
  }

  storage.transactionSync(() => {
    storage.sql.exec("DELETE FROM chat_links WHERE thread_id = ?", threadId)
    storage.sql.exec(
      `INSERT INTO chat_links (thread_id, kind, ref, url, branch, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      threadId,
      link.kind,
      link.ref,
      link.url,
      link.branch,
      link.source,
      now,
      now,
    )
  })
}

/** Stores a link's health after an update (see `nextHealth`). */
export function saveLinkHealth(
  storage: DurableObjectStorage,
  threadId: number,
  health: LinkHealth,
  now: number,
): void {
  storage.sql.exec(
    `UPDATE chat_links SET state = ?, title = ?, branch = ?, ci = ?, ci_sha = ?, review = ?,
        fix_attempts = ?, updated_at = ?
      WHERE thread_id = ?`,
    health.state,
    health.title,
    health.branch,
    health.ci,
    health.ciSha,
    health.review,
    health.fixAttempts,
    now,
    threadId,
  )
}

/** Turns Auto-fix CI on or off; either way the fix count starts over. */
export function setLinkAutoFix(storage: DurableObjectStorage, threadId: number, on: boolean) {
  storage.sql.exec(
    "UPDATE chat_links SET auto_fix = ?, fix_attempts = 0 WHERE thread_id = ?",
    on ? 1 : 0,
    threadId,
  )
}

/** Forgets a chat's link and its wakes. */
export function deleteChatLink(storage: DurableObjectStorage, threadId: number): void {
  storage.sql.exec("DELETE FROM chat_links WHERE thread_id = ?", threadId)
  storage.sql.exec("DELETE FROM chat_link_wakes WHERE thread_id = ?", threadId)
}

/**
 * Records that an event woke the chat: for the hourly cap, the head commit whose failure it was
 * (so the same failure wakes once), and one more fix try when it asked for a fix.
 */
export function recordLinkWake(
  storage: DurableObjectStorage,
  threadId: number,
  wake: { at: number; sha: string | null; fix: boolean },
): void {
  storage.sql.exec("INSERT INTO chat_link_wakes (thread_id, at) VALUES (?, ?)", threadId, wake.at)
  storage.sql.exec("DELETE FROM chat_link_wakes WHERE at <= ?", wake.at - WAKE_KEEP_MS)

  if (wake.sha) {
    storage.sql.exec("UPDATE chat_links SET woke_sha = ? WHERE thread_id = ?", wake.sha, threadId)
  }

  if (wake.fix) {
    storage.sql.exec(
      "UPDATE chat_links SET fix_attempts = fix_attempts + 1 WHERE thread_id = ?",
      threadId,
    )
  }
}

/** How many times events woke the chat after `since`. */
export function linkWakesSince(
  storage: DurableObjectStorage,
  threadId: number,
  since: number,
): number {
  const [row] = storage.sql
    .exec<{ count: number }>(
      "SELECT COUNT(*) AS count FROM chat_link_wakes WHERE thread_id = ? AND at > ?",
      threadId,
      since,
    )
    .toArray()

  return row?.count ?? 0
}
