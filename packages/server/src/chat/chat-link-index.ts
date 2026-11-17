import { LinkedChat } from "@vex/core/protocol/chat-links"

/**
 * The user's hub's index of chat links (`chat_link_keys`): which bot's chat follows each routing
 * key, so an event that arrives at one bot's webhook reaches the right chat of any bot. Each
 * BotAgent keeps its own chat's keys here; its `chat_links` row is the truth.
 */

/** Replaces a chat's keys (none: it follows nothing). */
export function setChatLinkKeys(
  storage: DurableObjectStorage,
  chat: LinkedChat,
  keys: readonly string[],
): void {
  storage.sql.exec(
    "DELETE FROM chat_link_keys WHERE bot_id = ? AND thread_id = ?",
    chat.botId,
    chat.threadId,
  )

  for (const key of new Set(keys)) {
    storage.sql.exec(
      "INSERT INTO chat_link_keys (key, bot_id, thread_id) VALUES (?, ?, ?)",
      key,
      chat.botId,
      chat.threadId,
    )
  }
}

/** The chats that follow any of `keys`, each once. */
export function linkedChats(storage: DurableObjectStorage, keys: readonly string[]): LinkedChat[] {
  if (keys.length === 0) return []

  return storage.sql
    .exec(
      `SELECT DISTINCT bot_id AS botId, thread_id AS threadId FROM chat_link_keys
        WHERE key IN (${keys.map(() => "?").join(", ")}) ORDER BY bot_id, thread_id`,
      ...keys,
    )
    .toArray()
    .map((row) => LinkedChat.parse(row))
}

/** Forgets every link of a deleted bot. */
export function dropBotLinkKeys(storage: DurableObjectStorage, botId: number): void {
  storage.sql.exec("DELETE FROM chat_link_keys WHERE bot_id = ?", botId)
}
