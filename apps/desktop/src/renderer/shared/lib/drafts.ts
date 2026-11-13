import { isUndefined } from "@kriyabot/shared/guards"

import { type DraftEntries, parseDrafts, serializeDrafts } from "./draft-entries"

/** Each account's drafts live under their own key, so one account never reads another's. */
const STORAGE_PREFIX = "kriyabot-drafts:"

/** Typing settles this long before the drafts are written to storage. */
const WRITE_DELAY_MS = 500

/**
 * Unsent text, scoped to an account and conversation. Kept in this browser's localStorage so it
 * survives a reload or relaunch, and erased from it on sign-out. The map is module state, so on
 * the server it would be shared by every request: only the browser reads or writes it, and server
 * reads always see an empty draft.
 */
const drafts = new Map<string, DraftEntries>()

/** Accounts with a write waiting for typing to settle. */
const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>()

let flushesOnLeave = false

/** True in the browser, where module state belongs to one signed-in tab. */
function onClient(): boolean {
  return !isUndefined(globalThis.window)
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`
}

/** The account's stored drafts as text, or null when storage is empty, blocked or missing. */
function readStored(userId: string): string | null {
  try {
    return window.localStorage.getItem(storageKey(userId))
  } catch {
    return null
  }
}

/** The account's drafts, loaded from storage on first use. */
function accountDrafts(userId: string): DraftEntries {
  const loaded = drafts.get(userId)

  if (loaded) return loaded

  const entries = parseDrafts(readStored(userId), Date.now())

  drafts.set(userId, entries)

  return entries
}

/** Writes the account's drafts to storage now. */
function flush(userId: string): void {
  clearTimeout(pendingWrites.get(userId))
  pendingWrites.delete(userId)

  const entries = drafts.get(userId)

  if (!entries) return

  const stored = serializeDrafts(entries, Date.now())

  try {
    if (stored === null) window.localStorage.removeItem(storageKey(userId))
    else window.localStorage.setItem(storageKey(userId), stored)
  } catch {
    // Storage blocked or full: the drafts still last for this session.
  }
}

function flushAll(): void {
  for (const userId of pendingWrites.keys()) flush(userId)
}

/** Writes the account's drafts once typing settles; a reload or close writes them at once. */
function scheduleWrite(userId: string): void {
  clearTimeout(pendingWrites.get(userId))
  pendingWrites.set(
    userId,
    setTimeout(() => flush(userId), WRITE_DELAY_MS),
  )

  if (flushesOnLeave) return

  flushesOnLeave = true
  window.addEventListener("pagehide", flushAll)
}

/** Reads this account's unsent conversation text. */
export function readDraft(userId: string, key: string): string {
  if (!onClient()) return ""

  return accountDrafts(userId).get(key)?.text ?? ""
}

/** Saves or removes this account's unsent conversation text; a no-op outside the browser. */
export function saveDraft(userId: string, key: string, text: string): void {
  if (!onClient()) return

  const entries = accountDrafts(userId)

  if (text) entries.set(key, { text, savedAt: Date.now() })
  else entries.delete(key)

  scheduleWrite(userId)
}

/** Erases private drafts, in memory and in storage, when leaving an account. */
export function discardDrafts(userId: string): void {
  clearTimeout(pendingWrites.get(userId))
  pendingWrites.delete(userId)
  drafts.delete(userId)

  if (!onClient()) return

  try {
    window.localStorage.removeItem(storageKey(userId))
  } catch {
    // Storage blocked: nothing was written there either.
  }
}
