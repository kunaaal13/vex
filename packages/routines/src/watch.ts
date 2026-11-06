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
    .map((line) => line.replaceAll(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, WATCH_TEXT_MAX)
}

/** Lines that appeared in `after` and lines that left from `before` (order kept, capped). */
export function lineDiff(before: string, after: string): { added: string[]; removed: string[] } {
  const was = new Set(before.split("\n").filter(Boolean))
  const now = new Set(after.split("\n").filter(Boolean))

  return {
    added: [...now].filter((line) => !was.has(line)).slice(0, DIFF_LINES_MAX),
    removed: [...was].filter((line) => !now.has(line)).slice(0, DIFF_LINES_MAX),
  }
}

/** The routine's prompt with what changed on the watched page, for the bot's turn. */
export function watchPrompt(
  prompt: string,
  url: string,
  diff: { added: string[]; removed: string[] },
  current: string,
): string {
  const block = (title: string, lines: string[]) =>
    lines.length > 0 ? [`${title}:`, ...lines.map((line) => `  ${line}`)] : []
  const excerpt = current.length > EXCERPT_MAX ? `${current.slice(0, EXCERPT_MAX)}…` : current

  return [
    `The page you watch changed: ${url}`,
    ...block("New lines", diff.added),
    ...block("Removed lines", diff.removed),
    "",
    "The page now reads:",
    excerpt,
    "",
    "---",
    prompt,
  ].join("\n")
}
