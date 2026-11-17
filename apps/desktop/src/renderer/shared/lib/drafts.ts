import { isUndefined } from "@vex/core/shared/guards"

import { type DraftEntries, parseDrafts, serializeDrafts } from "./draft-entries"
import { legacyKeyOf, readWithLegacy } from "./legacy-keys"

/** Typing settles this long before the drafts are written to storage. */
const WRITE_DELAY_MS = 500

/** True in the browser, where module state belongs to one signed-in tab. */
function onClient(): boolean {
  return !isUndefined(globalThis.window)
}

/** Every store's flush, run together when the page goes away. */
const flushes = new Set<() => void>()

let flushesOnLeave = false

function flushAll(): void {
  for (const flush of flushes) flush()
}

/** One kind of private unsent text per account and conversation, kept under its own prefix. */
interface TextStore {
  read: (userId: string, key: string) => string
  save: (userId: string, key: string, text: string) => void
  discard: (userId: string) => void
}

/**
 * Unsent text, scoped to an account and conversation. Kept in this browser's localStorage under
 * `prefix + userId`, so one account never reads another's, and it survives a reload or relaunch.
 * The map is module state, so on the server it would be shared by every request: only the browser
 * reads or writes it, and server reads always see nothing.
 */
function textStore(prefix: string): TextStore {
  const accounts = new Map<string, DraftEntries>()
  // Accounts with a write waiting for typing to settle.
  const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>()

  const storageKey = (userId: string) => `${prefix}${userId}`

  function readStored(userId: string): string | null {
    try {
      return readWithLegacy(storageKey(userId), window.localStorage)
    } catch {
      return null
    }
  }

  function entriesOf(userId: string): DraftEntries {
    const loaded = accounts.get(userId)

    if (loaded) return loaded

    const entries = parseDrafts(readStored(userId), Date.now())

    accounts.set(userId, entries)

    return entries
  }

  function flush(userId: string): void {
    clearTimeout(pendingWrites.get(userId))
    pendingWrites.delete(userId)

    const entries = accounts.get(userId)

    if (!entries) return

    const stored = serializeDrafts(entries, Date.now())
    const legacy = legacyKeyOf(storageKey(userId))

    // Removing the last draft is a deletion, so the pre-rename key has to go too: a read would
    // otherwise find it still there and copy the deleted text forward again.
    try {
      if (stored === null) {
        window.localStorage.removeItem(storageKey(userId))

        if (legacy !== null) window.localStorage.removeItem(legacy)
      } else {
        window.localStorage.setItem(storageKey(userId), stored)
      }
    } catch {
      // Storage blocked or full: the text still lasts for this session.
    }
  }

  flushes.add(() => {
    for (const userId of pendingWrites.keys()) flush(userId)
  })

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

  return {
    read(userId, key) {
      if (!onClient()) return ""

      return entriesOf(userId).get(key)?.text ?? ""
    },
    save(userId, key, text) {
      if (!onClient()) return

      const entries = entriesOf(userId)

      if (text) entries.set(key, { text, savedAt: Date.now() })
      else entries.delete(key)

      scheduleWrite(userId)
    },
    discard(userId) {
      clearTimeout(pendingWrites.get(userId))
      pendingWrites.delete(userId)
      accounts.delete(userId)

      if (!onClient()) return

      try {
        window.localStorage.removeItem(storageKey(userId))

        // A draft written before the rename still sits under the old key, and a read would copy it
        // forward again. Sign-out is a privacy boundary, so both names go.
        const legacy = legacyKeyOf(storageKey(userId))

        if (legacy !== null) window.localStorage.removeItem(legacy)
      } catch {
        // Storage blocked: nothing was written there either.
      }
    },
  }
}

/** What each conversation's composer holds. */
const drafts = textStore("vex-drafts:")

/** Text set aside with ⌘S, one per conversation, until ⌘S brings it back. */
const stashes = textStore("vex-stash:")

/** Reads this account's unsent conversation text. */
export function readDraft(userId: string, key: string): string {
  return drafts.read(userId, key)
}

/** Saves or removes this account's unsent conversation text; a no-op outside the browser. */
export function saveDraft(userId: string, key: string, text: string): void {
  drafts.save(userId, key, text)
}

/** Reads the text this account stashed in a conversation, or "" when nothing is stashed. */
export function readStash(userId: string, key: string): string {
  return stashes.read(userId, key)
}

/** Stashes text for a conversation, or clears its stash with "". Same limits as drafts. */
export function saveStash(userId: string, key: string, text: string): void {
  stashes.save(userId, key, text)
}

/** Erases private drafts and stashes, in memory and in storage, when leaving an account. */
export function discardDrafts(userId: string): void {
  drafts.discard(userId)
  stashes.discard(userId)
}
