/**
 * Unsent composer text per chat, kept while the app is open, so switching chats never loses what
 * the user was typing. Keys: `bot:<botId>:<threadId>`, `room:<roomId>`.
 */
const drafts = new Map<string, string>()

export function readDraft(key: string): string {
  return drafts.get(key) ?? ""
}

export function saveDraft(key: string, text: string): void {
  if (text) drafts.set(key, text)
  else drafts.delete(key)
}
