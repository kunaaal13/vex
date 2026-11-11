/**
 * React keys for a list of texts that may repeat and has no ids: each text, numbered by how many
 * times it came before (`a`, `a#2`). Stable while earlier items stay put, unlike an index.
 */
export function occurrenceKeys(values: readonly string[], prefix = ""): string[] {
  const seen = new Map<string, number>()

  return values.map((value) => {
    const count = (seen.get(value) ?? 0) + 1

    seen.set(value, count)

    return count === 1 ? `${prefix}${value}` : `${prefix}${value}#${count}`
  })
}
