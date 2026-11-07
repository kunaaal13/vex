/** Bot role drafting: what the model is asked, and how its answer becomes a role. Pure. */

/** The longest role kept (matches the role field's limit). */
export const ROLE_MAX = 2000

/** The one-off prompt that turns a user's rough notes into a bot's instructions. */
export function rolePrompt(input: { name: string; notes: string }): string {
  return [
    `Write the instructions for an AI assistant named ${input.name || "this bot"}, from the user's notes below.`,
    "",
    'Write TO the assistant, as its instructions ("You help …", "Suggest …"). Never describe it to the user (not "Wanderer helps you …" or "You can use …").',
    "",
    "Shape:",
    '- First line: one sentence on its purpose, starting "You help the user …" or "You are …".',
    "- Then 3 to 6 bullet points, each an instruction starting with a verb: what to do, how to answer (tone, length, format), and what to check with the user before acting.",
    "",
    "Rules:",
    "- Keep every specific detail from the notes (names, tools, sites, preferences).",
    "- Add nothing the notes do not imply: no invented tools, accounts or facts.",
    "- Plain words, under 150 words. Reply with the instructions only: no heading, no preamble, no quotes.",
    "",
    "The user's notes:",
    input.notes.trim() || `(none: a general helpful assistant called ${input.name})`,
  ].join("\n")
}

/** A model's answer as a role: preamble and wrapping quotes dropped, capped. Null when empty. */
export function cleanRole(raw: string): string | null {
  const text = raw
    .trim()
    .replace(/^(here (are|is)[^\n]*:\s*\n)/i, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim()

  return text ? text.slice(0, ROLE_MAX) : null
}
