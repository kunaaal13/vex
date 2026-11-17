/** Findings a bot already reported to the user, as data and as a prompt section. Pure. */

/** One reported finding. */
export interface Reported {
  key: string
  summary: string
  at: number
}

/** Reported findings as an information section for a background prompt, or "" when none. */
export function reportedSection(rows: readonly Reported[]): string {
  if (rows.length === 0) return ""

  const lines = rows.map(
    (row) => `- ${row.key}: ${row.summary} (${new Date(row.at).toISOString().slice(0, 10)})`,
  )

  return [
    "[Already reported to the user · information] Do not report these again unless something about them changed; use was_reported for others.",
    ...lines,
  ].join("\n")
}
