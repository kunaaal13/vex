/** Bot role drafting: what the model is asked, and how its answer becomes a role. Pure. */

/** The longest role kept (matches the role field's limit). */
export const ROLE_MAX = 2000

/** Notes this short are a hint to write from; longer text is a role to reformat, keeping all of it. */
const HINT_WORDS = 25

/** Write from nothing (or a hint), or reformat a role the user already wrote. */
export type RoleMode = "write" | "reformat"

/** Which mode a "Write with AI" press means for the text in the field. */
export function roleMode(notes: string): RoleMode {
  return notes.trim().split(/\s+/).filter(Boolean).length > HINT_WORDS ? "reformat" : "write"
}

const VOICE =
  'Write TO the assistant, as its instructions ("You help …", "Suggest …"). Never describe it to the user (not "Wanderer helps you …" or "You can use …").'

// The writing-for-agents skill (packages/skills BUNDLED_SKILLS), boiled down for a bot's role:
// the same rules the built-in templates are written to.
const FORMAT_RULES = [
  "Shape (follow the writing-for-agents rules):",
  '- First line: one sentence on its purpose, starting "You help the user …" or "You are …", that names one anchor term for the bot\'s job (e.g. "sourced answers", "ranked fixes"). Reuse that term below.',
  "- Then bullet points, each an instruction starting with a verb: what to do, how to answer (tone, length, format), and what to check with the user before acting.",
  "- One bullet per distinct case; merge bullets that say the same thing in other words.",
  '- State behaviour positively: write what to do ("Ask before sending"), not only what to avoid.',
  '- Where a bullet is a task, end it on when it is done ("… until every claim has a source").',
  "- Leave out what any assistant already does by default (be helpful, be polite, be accurate).",
]

/** The one-off prompt that writes a bot's instructions, or reformats the ones the user wrote. */
export function rolePrompt(input: { name: string; notes: string }): string {
  const name = input.name || "this bot"
  const notes = input.notes.trim()

  if (roleMode(notes) === "reformat") {
    return [
      `Reformat these instructions for an AI assistant named ${name}. Keep everything they say: every rule, detail, name and preference. Only restructure, tighten wording and fix grammar.`,
      "",
      VOICE,
      "",
      ...FORMAT_RULES,
      "- Use as many bullet points as the content needs; group related rules.",
      "",
      "Add nothing new. Reply with the instructions only: no heading, no preamble, no quotes.",
      "",
      "The instructions:",
      notes,
    ].join("\n")
  }

  return [
    `Write the instructions for an AI assistant named ${name}, from the user's notes below.`,
    "",
    VOICE,
    "",
    ...FORMAT_RULES,
    "- 3 to 6 bullet points.",
    "",
    "Rules:",
    "- Keep every specific detail from the notes (names, tools, sites, preferences).",
    "- Add nothing the notes do not imply: no invented tools, accounts or facts.",
    "- Plain words, under 150 words. Reply with the instructions only: no heading, no preamble, no quotes.",
    "",
    "The user's notes:",
    notes || `(none: a general helpful assistant called ${name}; keep it short and general)`,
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
