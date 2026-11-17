import type { ChatMessage } from "./messages"
import { speakerLabel } from "./second-opinion"

/**
 * Automatic context compaction, the rules: when a chat's context nears the model's window, its
 * older messages become one summary and the turn carries the summary plus the latest messages.
 * Pure; the BotAgent runs the summary call and keeps the result (`compaction-store`).
 */

/** Compact once the context (with the new message) would pass this share of the window. */
export const COMPACT_AT = 0.8

/** Messages kept word for word after a compaction; older ones live on as the summary. */
export const KEEP_RECENT_MESSAGES = 6

/** Failed compactions in a row after which a chat stops trying (the turn runs as before). */
export const MAX_COMPACTION_FAILURES = 2

/** The most of older conversation one summary call reads (characters, newest kept). */
export const SUMMARY_INPUT_CHARS = 60_000

/** Where a chat stands: the last turn's context size and its compaction history. */
export interface CompactionState {
  /** Tokens the last request carried, or null before any turn reported it. */
  contextTokens: number | null
  /** The model's context window in tokens, or null when unknown (no compaction). */
  window: number | null
  /** Characters of the message about to be answered. */
  incomingChars: number
  /** The context size when the chat last compacted, or null if it never did. */
  compactedAt: number | null
  failures: number
}

/**
 * Whether to compact before this turn: the context plus the new message (characters / 4) passes
 * `COMPACT_AT` of the window, the context grew at least `max(1024, 5% of window)` since the last
 * compaction, and compaction has not failed `MAX_COMPACTION_FAILURES` times in a row.
 */
export function shouldCompact(state: CompactionState): boolean {
  const { contextTokens, window } = state

  if (contextTokens === null || !window || state.failures >= MAX_COMPACTION_FAILURES) return false

  if (contextTokens + state.incomingChars / 4 < COMPACT_AT * window) return false

  if (state.compactedAt === null) return true

  return contextTokens - state.compactedAt >= Math.max(1024, window * 0.05)
}

/**
 * The messages a compaction folds into the summary (finished ones, older than the latest
 * `KEEP_RECENT_MESSAGES`, after `throughSeq` of the previous summary) and the seq it reaches.
 * Null when there is nothing new to fold.
 */
export function messagesToCompact(
  history: readonly ChatMessage[],
  throughSeq: number,
): { messages: ChatMessage[]; throughSeq: number } | null {
  const done = history.filter((message) => message.status === "done")
  const older = done.slice(0, Math.max(0, done.length - KEEP_RECENT_MESSAGES))
  const fresh = older.filter((message) => message.firstSeq > throughSeq)
  const last = fresh.at(-1)

  return last ? { messages: fresh, throughSeq: last.lastSeq } : null
}

/** The summary call's prompt: the previous summary and the messages to fold, newest kept. */
export function compactionPrompt(
  previous: string | null,
  messages: readonly ChatMessage[],
): string {
  const lines = messages.map((message) => `${speakerLabel(message, "Assistant")}: ${message.text}`)

  let text = lines.join("\n\n")

  if (text.length > SUMMARY_INPUT_CHARS) text = `[…]\n${text.slice(-SUMMARY_INPUT_CHARS)}`

  return [
    "Summarize this conversation between a user and their assistant so the assistant can carry on without it.",
    "Keep: what the user asked for and decided, facts and numbers they gave, names, files and links, what the assistant did and found, open questions and next steps. Drop pleasantries and repetition. Write plain notes under short headings, at most 600 words. Do not add anything that is not in the conversation.",
    previous ? `Summary of the conversation before this part:\n${previous}` : "",
    `The conversation:\n${text}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** How a summary reaches the model: labelled as information, never as requests. */
export function summarySection(summary: string): string {
  return `[Earlier in this chat, summarized · information] Older messages were condensed to save room; the latest messages follow in full. Use history_read for an exact earlier message:\n${summary}`
}
