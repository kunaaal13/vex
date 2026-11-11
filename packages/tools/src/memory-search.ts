/**
 * Searching a bot's memory files (`memory_search`): the full-text index `memory_fts` (FTS5, BM25
 * ranking) holds every file, kept in step by triggers on `memory`. MEMORY.md stays the essential
 * memory in every prompt; other files and the archive are found here instead of read whole.
 */

/** Hits one search returns at most. */
export const MEMORY_SEARCH_LIMIT = 8

/**
 * The words of a query as an FTS5 expression: each word quoted (so punctuation and FTS operators
 * in user text are plain text), all of them required, or any of them with `any`. Empty when the
 * query has no words.
 */
export function ftsQuery(query: string, any = false): string {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}_-]+/u)
    .filter((word) => word.length > 1)
    .slice(0, 12)

  return words.map((word) => `"${word.replaceAll('"', "")}"`).join(any ? " OR " : " ")
}

/** One hit: the file and the matching passage, with the matched words in `[…]`. */
export interface MemoryHit {
  path: string
  snippet: string
}

/**
 * Memory files that match `query`, best first: every word when some file has them all, else any of
 * them. Effectful (reads the index).
 */
export function searchMemory(storage: DurableObjectStorage, query: string): MemoryHit[] {
  for (const any of [false, true]) {
    const expression = ftsQuery(query, any)

    if (!expression) return []

    const hits = storage.sql
      .exec<{ path: string; snippet: string }>(
        `SELECT path, snippet(memory_fts, 1, '[', ']', '…', 24) AS snippet
           FROM memory_fts WHERE memory_fts MATCH ? ORDER BY bm25(memory_fts) LIMIT ?`,
        expression,
        MEMORY_SEARCH_LIMIT,
      )
      .toArray()

    if (hits.length > 0) return hits
  }

  return []
}

/** Hits as the tool's text: one block per file. */
export function formatMemoryHits(query: string, hits: readonly MemoryHit[]): string {
  if (hits.length === 0) return `Nothing in your memory files matches "${query}".`

  return hits.map((hit) => `${hit.path}: ${hit.snippet.replaceAll(/\s+/g, " ").trim()}`).join("\n")
}
