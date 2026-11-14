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

/** Above this many cells, the middle of a file diff shows as removed then added, not aligned. */
const MAX_LCS_CELLS = 250_000

/** One row of a file diff: a line, or a fold standing for `hidden` unchanged lines. */
export type FileDiffRow = DiffLine | { id: number; kind: "fold"; hidden: number }

/** Lines added and removed, for a file's `+3 −1`. */
export interface DiffStat {
  added: number
  removed: number
}

/**
 * A file's change as rows with `context` unchanged lines around each change and the rest folded.
 * The shared head and tail are cut before aligning, and a middle too large to align (or with one
 * side empty) shows as removed then added, so big files stay cheap. A new file (`before` null) is all added. Pure.
 */
export function fileDiffRows(
  before: string | null,
  after: string,
  context = 3,
): { rows: FileDiffRow[]; stat: DiffStat } {
  const a = before === null ? [] : before.split("\n")
  const b = after.split("\n")

  let head = 0

  while (head < a.length && head < b.length && a[head] === b[head]) head++

  let tail = 0

  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++
  }

  const midA = a.slice(head, a.length - tail)
  const midB = b.slice(head, b.length - tail)

  // One side empty (or too large to align): removed then added, no alignment needed.
  const aligned = midA.length > 0 && midB.length > 0 && midA.length * midB.length <= MAX_LCS_CELLS

  const changes = aligned
    ? lineDiff(midA.join("\n"), midB.join("\n")).map(({ kind, text }) => ({ kind, text }))
    : [
        ...midA.map((text) => ({ kind: "removed" as const, text })),
        ...midB.map((text) => ({ kind: "added" as const, text })),
      ]

  const all = [
    ...a.slice(0, head).map((text) => ({ kind: "same" as const, text })),
    ...changes,
    ...a.slice(a.length - tail).map((text) => ({ kind: "same" as const, text })),
  ]

  const stat: DiffStat = { added: 0, removed: 0 }
  const near = new Set<number>()

  all.forEach((line, index) => {
    if (line.kind === "same") return

    if (line.kind === "added") stat.added++
    else stat.removed++

    for (let at = index - context; at <= index + context; at++) near.add(at)
  })

  const rows: FileDiffRow[] = []
  let hidden = 0

  all.forEach((line, index) => {
    if (!near.has(index)) {
      hidden++

      return
    }

    if (hidden > 0) rows.push({ id: rows.length, kind: "fold", hidden })

    hidden = 0
    rows.push({ id: rows.length, ...line })
  })

  if (hidden > 0 && rows.length > 0) rows.push({ id: rows.length, kind: "fold", hidden })

  return { rows, stat }
}
