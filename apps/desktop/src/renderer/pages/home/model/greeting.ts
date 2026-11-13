/** The part of the day a greeting names. */
export type DayPart = "morning" | "afternoon" | "evening"

/** Morning until noon, afternoon until 5 pm, evening otherwise (late night included). */
export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "morning"

  if (hour >= 12 && hour < 17) return "afternoon"

  return "evening"
}

/** The first word of a display name, or "" when there is none. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? ""
}

/** Home's heading: "Good morning, Ada", or "Good morning" without a name. */
export function greeting(name: string, hour: number): string {
  const first = firstName(name)
  const part = dayPart(hour)

  return first ? `Good ${part}, ${first}` : `Good ${part}`
}

/**
 * One line that says what a bot is for: the first line of its role with markdown markers
 * (headings, list bullets, emphasis) taken off, or "" when the role is empty.
 */
export function roleLine(role: string): string {
  for (const line of role.split("\n")) {
    const text = line
      .replace(/^\s*(#+|[-*+]|\d+[.)])\s+/, "")
      .replaceAll(/[*_`]/g, "")
      .trim()

    if (text) return text
  }

  return ""
}
