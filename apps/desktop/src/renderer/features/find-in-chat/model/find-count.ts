import type { DesktopFindResult } from "@kriyabot/protocol/desktop"

/** The find bar's count: empty before a result, "No results", or "3 of 12". */
export function findCountLabel(result: DesktopFindResult | null): string {
  if (!result) return ""

  if (result.matches === 0) return "No results"

  return `${result.activeMatchOrdinal} of ${result.matches}`
}
