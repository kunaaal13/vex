import { CommitmentReport } from "@vex/core/commitments/schema"

/** A stored `commitment_report`, or null when none was made or it no longer parses. */
export function parseReport(json: string | null): CommitmentReport | null {
  if (json === null) return null

  try {
    return CommitmentReport.safeParse(JSON.parse(json)).data ?? null
  } catch {
    return null
  }
}
