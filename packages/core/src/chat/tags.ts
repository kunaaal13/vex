import type { ChatMessage } from "@vex/core/chat/messages"

/**
 * Tags a user writes in a message: `/skill-name` for a skill, `#server` for an MCP server (the
 * composer inserts them as pills). Pure: shared by the BotAgent and the browser.
 */

/** `/name` not glued to a word, path or URL before it. */
const SKILL_TAG = /(?<![\p{L}\p{N}_./:-])\/([a-z0-9][a-z0-9-]*)(?![\p{L}\p{N}_/-])/gu

/** `#name` not glued to a word before it. */
const SERVER_TAG = /(?<![\p{L}\p{N}_#&])#([\p{L}\p{N}][\p{L}\p{N}_.-]*)(?![\p{L}\p{N}_-])/gu

/** Zero-width space: put after a tag's first character, it stops the tag matching but reads the same. */
const TAG_BREAK = "\u200B"

/** Where a `/skill`, `#server` or `@Name` could start: the same left edges `SKILL_TAG`, `SERVER_TAG` and room @mentions use. */
const TAG_STARTS = [
  /(?<![\p{L}\p{N}_./:-])\/(?=[\p{L}\p{N}])/gu,
  /(?<![\p{L}\p{N}_#&])#(?=[\p{L}\p{N}])/gu,
  /(?<![\p{L}\p{N}_.+-])@(?=[\p{L}\p{N}_])/gu,
]

/**
 * Text from outside (a webhook body) with every tag start broken by a zero-width space, so it
 * cannot tag a skill or server (`tagHint`) or @mention a room member. URLs and emails read the same.
 */
export function untagged(text: string): string {
  return TAG_STARTS.reduce((out, pattern) => out.replace(pattern, `$&${TAG_BREAK}`), text)
}

/** Names from `pattern` in `text` that are in `known` (case-insensitive), first use first. */
function tagged(text: string, pattern: RegExp, known: readonly string[]): string[] {
  const byLower = new Map(known.map((name) => [name.toLowerCase(), name]))

  const found = [...text.matchAll(pattern)].flatMap(
    (match) => byLower.get((match[1] ?? "").toLowerCase()) ?? [],
  )

  return [...new Set(found)]
}

/** The bot's skills and MCP servers a message tags. */
export function tagsIn(
  text: string,
  known: { skills: readonly string[]; servers: readonly string[] },
) {
  return {
    skills: tagged(text, SKILL_TAG, known.skills),
    servers: tagged(text, SERVER_TAG, known.servers),
  }
}

/**
 * One line added after a user message that tags skills or servers, so the bot acts on the tag;
 * empty when the message tags none of the bot's.
 */
export function tagHint(
  text: string,
  known: { skills: readonly string[]; servers: readonly string[] },
): string {
  const { skills, servers } = tagsIn(text, known)

  const parts = [
    ...skills.map((name) => `the skill "${name}" (read its instructions before you start)`),
    ...servers.map((name) => `the "${name}" MCP server (use its tools for this)`),
  ]

  return parts.length > 0 ? `[The user tagged ${parts.join(" and ")}.]` : ""
}

/**
 * The thread with notes after the message being answered: a `[The user tagged …]` line when it
 * tags skills or servers, and `note` (Vector's [Setup]) when given.
 */
export function withTagHint(
  history: ChatMessage[],
  known: { skills: readonly string[]; servers: readonly string[] },
  note = "",
): ChatMessage[] {
  const last = history.findLastIndex((message) => message.role === "user")
  const asked = history[last]
  const hint = asked ? [tagHint(asked.text, known), note].filter(Boolean).join("\n\n") : ""

  if (!asked || !hint) return history

  return history.with(last, { ...asked, text: [asked.text, hint].filter(Boolean).join("\n\n") })
}
