/** Commit messages for a project chat's changes: what the model is asked, and what is kept. */

/** How much of the diff the prompt shows; the stat line list is always whole. */
const PATCH_EXCERPT = 12_000

/** The longest subject line kept. */
export const SUBJECT_MAX = 72

/** The one-off prompt that asks a model for a commit message from the files and the diff. */
export function commitMessagePrompt(files: readonly string[], patch: string): string {
  const excerpt = patch.length > PATCH_EXCERPT ? `${patch.slice(0, PATCH_EXCERPT)}\n…` : patch

  return [
    "Write a git commit message for these changes, in the Conventional Commits style:",
    "a subject line of at most 72 characters (type, optional scope, colon, imperative summary),",
    "then a blank line and at most three short lines on why, only if the diff shows it.",
    "Reply with the message only: no quotes, no code fences, no explanation.",
    "",
    "Changed files:",
    ...files.map((file) => `- ${file}`),
    "",
    "Diff:",
    excerpt,
  ].join("\n")
}

/**
 * A model's answer as a commit message, or a plain fallback naming the files when nothing usable
 * came back: fences and quotes stripped, the subject cut to {@link SUBJECT_MAX}.
 */
export function cleanCommitMessage(raw: string, files: readonly string[]): string {
  const lines = raw
    .replaceAll(/^```[\w-]*\s*$/gm, "")
    .split("\n")
    .map((line) => line.trimEnd())

  const start = lines.findIndex((line) => line.trim())
  const [first = "", ...rest] = start < 0 ? [] : lines.slice(start)
  const subject = first
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/^(commit message|subject)\s*:\s*/i, "")

  if (!subject) return fallbackMessage(files)

  const body = rest.join("\n").trim()
  const cut = subject.length > SUBJECT_MAX ? subject.slice(0, SUBJECT_MAX).trimEnd() : subject

  return body ? `${cut}\n\n${body}` : cut
}

/** "Update a.ts, b.ts and 3 more files": what a commit says when no model could write one. */
export function fallbackMessage(files: readonly string[]): string {
  const named = files.slice(0, 2).map((file) => file.split("/").at(-1) ?? file)
  const more = files.length - named.length

  if (named.length === 0) return "Update files"

  const list = more > 0 ? `${named.join(", ")} and ${more} more` : named.join(" and ")

  return `Update ${list}`.slice(0, SUBJECT_MAX)
}
