import { z } from "zod"

import { noteLine, STRUCK_LINE } from "./memory-rules"

/**
 * Background memory review, the rules: every so often a cheap, tool-less model call reads the
 * bot's recent chats and its MEMORY.md and proposes entries to add, update or forget. Only the
 * bot's own entries can change; what the user wrote stays as they wrote it. Pure; the BotAgent
 * makes the call and saves the result as a memory revision.
 */

/** Finished chat turns between reviews: 10, then 20, then every 40. */
export function reviewThreshold(reviews: number): number {
  if (reviews === 0) return 10

  return reviews === 1 ? 20 : 40
}

/** Entries one review may add at most. */
export const REVIEW_MAX_ADDS = 5

/** The most of recent conversation one review reads (characters, newest kept). */
export const REVIEW_INPUT_CHARS = 30_000

/** One revision of MEMORY.md, oldest first, with who wrote it (`user`, `bot:<id>`, …). */
export interface AuthoredBody {
  body: string | null
  actor: string
}

const isBotActor = (actor: string) => actor.startsWith("bot:") || actor === "system"

/**
 * The lines of MEMORY.md the user wrote: lines that first appeared in a revision by anyone but a
 * bot or the review. Lines already there in the oldest revision on record count as the user's,
 * since nobody knows who wrote them.
 */
export function userLines(revisions: readonly AuthoredBody[]): Set<string> {
  const owned = new Set<string>()
  let previous = new Set<string>()

  revisions.forEach((revision, index) => {
    const lines = new Set((revision.body ?? "").split("\n").filter((line) => line.trim()))

    for (const line of lines) {
      if (previous.has(line)) continue

      if (index === 0 || !isBotActor(revision.actor)) owned.add(line)
    }

    previous = lines
  })

  return owned
}

/** What the review proposes; line numbers refer to the numbered MEMORY.md in its prompt. */
export const MemoryReview = z.object({
  add: z
    .array(z.object({ text: z.string().trim().min(1).max(1000), until: z.string().nullish() }))
    .default([]),
  update: z
    .array(z.object({ line: z.int().positive(), text: z.string().trim().min(1).max(1000) }))
    .default([]),
  forget: z.array(z.object({ line: z.int().positive() })).default([]),
})

export type MemoryReview = z.infer<typeof MemoryReview>

/** The review call's prompt: numbered memory (the user's lines marked) and recent chats. */
export function reviewPrompt(
  memory: string,
  protectedLines: ReadonlySet<string>,
  conversation: string,
  today: string,
): string {
  const numbered = memory
    .split("\n")
    .map((line, index) => `${index + 1}${protectedLines.has(line) ? " [user]" : ""}: ${line}`)
    .join("\n")

  const recent =
    conversation.length > REVIEW_INPUT_CHARS
      ? `[…]\n${conversation.slice(-REVIEW_INPUT_CHARS)}`
      : conversation

  return [
    `You keep an assistant's long-term memory (MEMORY.md). Today is ${today}. Read the recent conversations and the memory, then return JSON only:`,
    '{"add":[{"text":"…","until":"YYYY-MM-DD or null"}],"update":[{"line":N,"text":"…"}],"forget":[{"line":N}]}',
    `Add lasting facts the assistant should remember across chats (preferences, people, ongoing projects, decisions), at most ${REVIEW_MAX_ADDS}, one short sentence each; skip anything already in memory. Update an entry that changed; forget one that is no longer true. Never update or forget a line marked [user]. Never store secrets, passwords or keys. When nothing needs to change, return {"add":[],"update":[],"forget":[]}.`,
    `MEMORY.md:\n${numbered || "(empty)"}`,
    `Recent conversations:\n${recent || "(none)"}`,
  ].join("\n\n")
}

/** The review's JSON from the model's text (the first object in it), or null when unreadable. */
export function parseReview(text: string): MemoryReview | null {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")

  if (start < 0 || end <= start) return null

  try {
    return MemoryReview.safeParse(JSON.parse(text.slice(start, end + 1))).data ?? null
  } catch {
    return null
  }
}

/** MEMORY.md with a review applied, and how many changes landed. */
export interface AppliedReview {
  body: string
  changes: number
}

/**
 * MEMORY.md with a review applied: new dated entries appended (at most `REVIEW_MAX_ADDS`), the
 * bot's own entries replaced or struck through. Lines the user wrote, headings and lines already
 * struck are never touched. Returns the body and how many changes landed.
 */
export function applyReview(
  body: string,
  review: MemoryReview,
  protectedLines: ReadonlySet<string>,
  now: number,
): AppliedReview {
  const lines = body ? body.split("\n") : []
  const existing = new Set(lines.map((line) => line.toLowerCase()))
  let changes = 0

  // Only a bot entry (a "- " line) that is not the user's and not already struck may change.
  const editable = (index: number) => {
    const line = lines[index]

    return (
      line !== undefined &&
      line.startsWith("- ") &&
      !protectedLines.has(line) &&
      !STRUCK_LINE.test(line)
    )
  }

  for (const { line, text } of review.update) {
    if (!editable(line - 1)) continue

    lines[line - 1] = noteLine(text, now)
    changes += 1
  }

  for (const { line } of review.forget) {
    const current = lines[line - 1]

    if (!editable(line - 1) || current === undefined) continue

    lines[line - 1] = `- ~~${current.slice(2)}~~ (dropped by review)`
    changes += 1
  }

  for (const entry of review.add.slice(0, REVIEW_MAX_ADDS)) {
    const line = noteLine(entry.text, now, entry.until ?? null)
    const fact = line.slice(line.indexOf(": ") + 2).toLowerCase()

    if ([...existing].some((known) => known.includes(fact))) continue

    lines.push(line)
    changes += 1
  }

  return { body: lines.join("\n"), changes }
}
