import { FilterValue, PointerFilter, type WebhookFilters } from "@vex/core/protocol/triggers"

/**
 * Webhook filters as the filters dialog edits them: event types as one comma-separated line, and
 * JSON-Pointer filters one per line as `/pointer = value` (a JSON value, or plain text).
 */

/** The event types as one line. */
export function eventsText(filters: WebhookFilters): string {
  return filters.events.join(", ")
}

/** The pointer filters, one per line. */
export function matchText(filters: WebhookFilters): string {
  return filters.match
    .map((filter) => `${filter.pointer} = ${JSON.stringify(filter.equals)}`)
    .join("\n")
}

/** Event types from a comma- or space-separated line, each once. */
export function parseEvents(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))]
}

/** A value as typed: JSON when it reads as a string, number, boolean or null, else the text itself. */
function parseValue(text: string): FilterValue {
  try {
    const parsed = FilterValue.safeParse(JSON.parse(text))

    return parsed.success ? parsed.data : text
  } catch {
    return text
  }
}

/** The pointer filters typed one per line, or the first line that is not one (1-based). */
export function parseMatch(text: string): { filters: PointerFilter[] } | { badLine: number } {
  const filters: PointerFilter[] = []
  const lines = text.split("\n")

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()

    if (!line) continue

    const at = line.indexOf("=")
    const parsed = PointerFilter.safeParse({
      pointer: at === -1 ? line : line.slice(0, at).trim(),
      equals: at === -1 ? null : parseValue(line.slice(at + 1).trim()),
    })

    if (at === -1 || !parsed.success) return { badLine: index + 1 }

    filters.push(parsed.data)
  }

  return { filters }
}
