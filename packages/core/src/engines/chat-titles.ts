/** Chat titles: what the bot is asked, and how its answer becomes a title. */

/** Longest title kept; longer answers are cut at a word. */
export const TITLE_MAX = 48

/** How much of the first exchange the title prompt sees. */
const EXCERPT = 1200

const clip = (text: string) => (text.length > EXCERPT ? `${text.slice(0, EXCERPT)}…` : text)

/** The one-off prompt that asks a model to name a chat from its first exchange. */
export function titlePrompt(userText: string, replyText: string): string {
  return [
    "Name this chat in 2 to 6 words, like a short heading. Reply with the title only:",
    "no quotes, no full stop, no explanation.",
    "",
    `User: ${clip(userText)}`,
    "",
    `Assistant: ${clip(replyText)}`,
  ].join("\n")
}

/** A model's answer as a title, or null when nothing usable came back. */
export function cleanTitle(raw: string): string | null {
  const line =
    raw
      .split("\n")
      .map((part) => part.trim())
      .find(Boolean) ?? ""

  const title = line
    .replace(/^(title|chat title)\s*:\s*/i, "")
    .replace(/^["'“”‘’*#\s]+|["'“”‘’*.\s]+$/g, "")
    .trim()

  if (!title) return null

  if (title.length <= TITLE_MAX) return title

  const cut = title.slice(0, TITLE_MAX)

  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 20)).trimEnd()}…`
}
