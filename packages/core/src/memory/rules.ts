import { isString, isUndefined } from "@vex/core/utils/guards"

/**
 * How a bot's memory stays useful: secrets never saved, dated entries that can expire, forgotten
 * entries struck through rather than deleted, and a budget that moves old entries to an archive.
 * Pure: the store applies these before writing.
 */

/** MEMORY.md stays within this many lines and characters; the rest moves to `ARCHIVE_FILE`. */
export const MEMORY_LINE_BUDGET = 200
export const MEMORY_CHAR_BUDGET = 8_000

/** Where entries go when MEMORY.md is over budget or they expired. */
export const ARCHIVE_FILE = "archive.md"

/** One `memory_note` entry at most. */
export const NOTE_CHARS = 1000

const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk|pk|rk)-(?:ant-|proj-|live-|test-)?[\w-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[\w]{20,}/g,
  /\bvci_[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}/g,
  /\bxox[abposr]-[\w-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g,
  /\b(?:lin|rnd)_(?:api|oauth)_[\w]{20,}/g,
  /(\b(?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\b\s*[:=]\s*)["']?[^\s"']{6,}/gi,
  /(\bBearer\s+)[\w.~+/-]{16,}=*/g,
]

/** Replaces anything that looks like a credential with `[redacted]`. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (out, pattern) =>
      // Without a capture group the second argument is the match's offset, not a prefix.
      out.replace(pattern, (match: string, prefix?: string | number) =>
        isString(prefix) && match.startsWith(prefix) ? `${prefix}[redacted]` : "[redacted]",
      ),
    text,
  )
}

/** `YYYY-MM-DD` of a time. */
export const isoDay = (now: number) => new Date(now).toISOString().slice(0, 10)

const DATED = /^- (\d{4}-\d{2}-\d{2}): /
const UNTIL = /\(until (\d{4}-\d{2}-\d{2})\)\s*$/

/** An entry struck through (`memory_forget`, the review): it leaves MEMORY.md at the next fit. */
export const STRUCK_LINE = /^- ~~.*~~/

const STRUCK = STRUCK_LINE

/** A dated memory bullet: `- 2026-11-07: text (until 2026-12-01)`. Secrets redacted, one line. */
export function noteLine(text: string, now: number, until?: string | null): string {
  const body = redactSecrets(text).replaceAll(/\s+/g, " ").trim().slice(0, NOTE_CHARS)
  const expiry = until && /^\d{4}-\d{2}-\d{2}$/.test(until) ? ` (until ${until})` : ""

  return `- ${isoDay(now)}: ${body}${expiry}`
}

/** Whether a line is an entry whose `until` date has passed. */
const expired = (line: string, today: string) => {
  const until = UNTIL.exec(line)?.[1]

  return !isUndefined(until) && until < today
}

/** MEMORY.md after `strikeEntry`, and the entry it struck (null when nothing matched). */
export interface StruckEntry {
  body: string
  hit: string | null
}

/**
 * Strikes through the first entry containing `match` (case-insensitive), keeping it visible in the
 * file with the day it was dropped. `hit` is false when nothing matched.
 */
export function strikeEntry(body: string, match: string, now: number): StruckEntry {
  const needle = match.trim().toLowerCase()
  const lines = body.split("\n")

  const index = lines.findIndex(
    (line) => line.startsWith("- ") && !STRUCK.test(line) && line.toLowerCase().includes(needle),
  )

  const hit = index === -1 || !needle ? null : (lines[index] ?? null)

  if (hit === null) return { body, hit: null }

  lines[index] = `- ~~${hit.slice(2)}~~ (dropped ${isoDay(now)})`

  return { body: lines.join("\n"), hit }
}

/** MEMORY.md within budget, and the lines that left it for the archive. */
export interface FittedMemory {
  body: string
  archived: string[]
}

/**
 * Keeps MEMORY.md within budget: struck and expired entries leave first, then the oldest dated
 * entries. Headings and undated lines stay. Returns what moved, for the archive.
 */
export function fitBudget(body: string, now: number): FittedMemory {
  const today = isoDay(now)
  const archived: string[] = []

  const lines = body.split("\n").filter((line) => {
    const leaves = STRUCK.test(line) || expired(line, today)

    if (leaves) archived.push(line)

    return !leaves
  })

  const kept = new Set(lines.map((_, index) => index))
  const remaining = () => lines.filter((_, index) => kept.has(index))

  const over = () => {
    const rest = remaining()

    return rest.length > MEMORY_LINE_BUDGET || rest.join("\n").length > MEMORY_CHAR_BUDGET
  }

  // Oldest dated entries first (dates sort as text); undated lines are the bot's own structure.
  const byAge = lines
    .flatMap((line, index) => {
      const day = DATED.exec(line)?.[1]

      return day === undefined ? [] : [{ line, index, day }]
    })
    .toSorted((a, b) => a.day.localeCompare(b.day) || a.index - b.index)

  for (const entry of byAge) {
    if (!over()) break

    kept.delete(entry.index)
    archived.push(entry.line)
  }

  return { body: remaining().join("\n"), archived }
}

/** MEMORY.md as the bot reads it in its instructions: without struck or expired entries. */
export function memoryForPrompt(body: string, now: number): string {
  const today = isoDay(now)

  return body
    .split("\n")
    .filter((line) => !STRUCK.test(line) && !expired(line, today))
    .join("\n")
}

/** Appends archived entries to the archive file's text under a dated heading. */
export function appendArchive(archive: string | null, entries: readonly string[], now: number) {
  const section = [`## Archived ${isoDay(now)}`, ...entries].join("\n")

  return archive?.trim() ? `${archive.trimEnd()}\n\n${section}\n` : `# Archive\n\n${section}\n`
}
