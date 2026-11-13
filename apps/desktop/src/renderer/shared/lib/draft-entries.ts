import { z } from "zod"

/** Longest draft kept across a restart; a longer one stays for the session only. */
export const MAX_STORED_DRAFT_CHARS = 100_000

/** Most drafts kept per account; the least recently edited go first. */
export const MAX_STORED_DRAFTS = 200

/** How long an untouched draft survives. */
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** One conversation's unsent text and when it was last edited. */
export interface DraftEntry {
  text: string
  savedAt: number
}

/** An account's drafts by conversation key. */
export type DraftEntries = Map<string, DraftEntry>

const StoredDrafts = z.object({
  v: z.literal(1),
  drafts: z.record(z.string(), z.object({ text: z.string(), savedAt: z.number() })),
})

/** True when an entry is worth keeping across a restart. */
function keepable(entry: DraftEntry, now: number): boolean {
  return (
    entry.text.length > 0 &&
    entry.text.length <= MAX_STORED_DRAFT_CHARS &&
    now - entry.savedAt < DRAFT_TTL_MS
  )
}

/** The entries to store: non-empty, not too long, not expired, at most the newest `MAX_STORED_DRAFTS`. */
export function pruneDrafts(entries: DraftEntries, now: number): DraftEntries {
  const kept = [...entries].filter(([, entry]) => keepable(entry, now))

  kept.sort(([, a], [, b]) => b.savedAt - a.savedAt)

  return new Map(kept.slice(0, MAX_STORED_DRAFTS))
}

/** Reads stored drafts; anything unreadable or of the wrong form gives none. */
export function parseDrafts(raw: string | null, now: number): DraftEntries {
  if (raw === null) return new Map()

  try {
    const stored = StoredDrafts.parse(JSON.parse(raw))

    return pruneDrafts(new Map(Object.entries(stored.drafts)), now)
  } catch {
    return new Map()
  }
}

/** The stored form of an account's drafts, or null when nothing is worth keeping. */
export function serializeDrafts(entries: DraftEntries, now: number): string | null {
  const kept = pruneDrafts(entries, now)

  if (kept.size === 0) return null

  return JSON.stringify({ v: 1, drafts: Object.fromEntries(kept) })
}
