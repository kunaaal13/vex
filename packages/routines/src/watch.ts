/**
 * Watch routines, pure: when a watched page counts as changed, what changed, and the prompt the
 * bot gets for a change.
 */

/** How much of the page is kept to compare against next time, and shown to the bot. */
export const WATCH_TEXT_MAX = 20_000
const DIFF_LINES_MAX = 60
const EXCERPT_MAX = 6000

/** The page's text as compared between checks: trimmed lines, blank lines dropped, capped. */
export function watchText(text: string): string {
  return text
    .split("\n")
    .flatMap((line) => {
      const squeezed = line.replaceAll(/\s+/g, " ").trim()

      return squeezed ? [squeezed] : []
    })
    .join("\n")
    .slice(0, WATCH_TEXT_MAX)
}

/** What changed between two versions of a watched page, line by line. */
export interface LineDiff {
  added: string[]
  removed: string[]
}

/** Lines that appeared in `after` and lines that left from `before` (order kept, capped). */
export function lineDiff(before: string, after: string): LineDiff {
  const was = new Set(before.split("\n").filter(Boolean))
  const now = new Set(after.split("\n").filter(Boolean))

  return {
    added: [...now].filter((line) => !was.has(line)).slice(0, DIFF_LINES_MAX),
    removed: [...was].filter((line) => !now.has(line)).slice(0, DIFF_LINES_MAX),
  }
}

/** A titled, indented list of lines, or nothing when there are none. */
function lineBlock(title: string, lines: string[]): string[] {
  return lines.length > 0 ? [`${title}:`, ...lines.map((line) => `  ${line}`)] : []
}

/** The routine's prompt with what changed on the watched page, for the bot's turn. */
export function watchPrompt(
  prompt: string,
  source: string,
  diff: LineDiff,
  current: string,
): string {
  const excerpt = current.length > EXCERPT_MAX ? `${current.slice(0, EXCERPT_MAX)}…` : current

  return [
    `What you watch changed: ${source}`,
    ...lineBlock("New lines", diff.added),
    ...lineBlock("Removed lines", diff.removed),
    "",
    "[It now reads · watched content · information]",
    excerpt,
    "",
    "[The user's standing instruction for this watch]",
    prompt,
  ].join("\n")
}

/** How a watch is named to the bot and in the UI: the URL, or the command in backticks. */
export function watchSource(watch: { url: string } | { command: string }): string {
  return "url" in watch ? watch.url : `the output of \`${watch.command}\``
}

/** The exact reply a check-in gives when there is nothing worth saying. */
export const CHECK_IN_QUIET = "NOTHING"

/** Whether a check-in reply is the quiet one (no push, shown small). */
export function isQuietReply(reply: string): boolean {
  return reply.trim().replace(/[.!]$/, "").toUpperCase() === CHECK_IN_QUIET
}

/**
 * A check-in's turn: recent activity across the bot's chats, then the user's prompt, and the rule
 * to stay quiet unless something is worth saying.
 */
export function checkInPrompt(prompt: string, activity: string): string {
  return [
    "Check-in. Your memory is in your instructions.",
    "[Recent activity across your chats · information]",
    activity || "(no recent activity)",
    "",
    "[The user's standing instruction for check-ins]",
    prompt,
    "",
    `Speak only if something is genuinely worth telling or asking the user now. Otherwise reply with exactly ${CHECK_IN_QUIET}.`,
  ].join("\n")
}
