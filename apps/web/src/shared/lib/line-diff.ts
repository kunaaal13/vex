/** One line of a diff: kept, removed from the old text, or added in the new one. */
export interface DiffLine {
  /** Its position in the diff: a stable key, since lines can repeat. */
  id: number
  kind: "same" | "removed" | "added"
  text: string
}

/**
 * A line diff of two short texts (a bot's role), by longest common subsequence. Pure; fine for the
 * few dozen lines it is used on.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n")

  const b = after.split("\n")

  // lengths[i][j]: the LCS length of a[i..] and b[j..].
  const lengths = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  )

  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lengths[i] ?? []

      row[j] =
        a[i] === b[j]
          ? (lengths[i + 1]?.[j + 1] ?? 0) + 1
          : Math.max(lengths[i + 1]?.[j] ?? 0, row[j + 1] ?? 0)
    }
  }

  const lines: DiffLine[] = []

  let i = 0

  let j = 0

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ id: lines.length, kind: "same", text: a[i] ?? "" })
      i++
      j++
    } else if ((lengths[i + 1]?.[j] ?? 0) >= (lengths[i]?.[j + 1] ?? 0)) {
      lines.push({ id: lines.length, kind: "removed", text: a[i] ?? "" })
      i++
    } else {
      lines.push({ id: lines.length, kind: "added", text: b[j] ?? "" })
      j++
    }
  }

  for (; i < a.length; i++) lines.push({ id: lines.length, kind: "removed", text: a[i] ?? "" })

  for (; j < b.length; j++) lines.push({ id: lines.length, kind: "added", text: b[j] ?? "" })

  return lines
}
