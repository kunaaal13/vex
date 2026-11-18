/**
 * Where each row of a single-column list sits, from row heights and the gap between them.
 *
 * A list that draws only the rows near the viewport still has to know its whole length, so a row
 * nobody has drawn is given an estimate and replaced by its measured height once it has been.
 */

/** A list's row positions: the top of each row, and the bottom of the last one. */
export interface RowLayout {
  /** The distance from the list's top to each row's top. */
  offsets: number[]
  /** The list's full height, gaps included. */
  total: number
}

/** The layout of `sizes` rows in one column, `gap` pixels apart. */
export function rowLayout(sizes: readonly number[], gap: number): RowLayout {
  const offsets: number[] = []
  let next = 0

  for (const size of sizes) {
    offsets.push(next)
    next += size + gap
  }

  return { offsets, total: Math.max(0, next - gap) }
}

/** The index of the row at `y`, or -1 above the first row. */
export function rowAt(offsets: readonly number[], y: number): number {
  let low = 0
  let high = offsets.length - 1
  let found = -1

  while (low <= high) {
    const middle = (low + high) >> 1

    if ((offsets[middle] ?? 0) <= y) {
      found = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }

  return found
}

/** The first and last rows a viewport shows, widened by `overscan` on both sides. */
export function visibleRows({
  layout,
  top,
  height,
  overscan,
}: {
  layout: RowLayout
  top: number
  height: number
  overscan: number
}): { start: number; end: number } {
  const count = layout.offsets.length

  if (count === 0) return { start: 0, end: 0 }

  const start = Math.max(0, rowAt(layout.offsets, top - overscan))
  const last = rowAt(layout.offsets, top + height + overscan)
  const end = Math.min(count, (last < 0 ? 0 : last + 1) + 1)

  return { start, end: Math.max(start, end) }
}

/**
 * The height a plainer row is given before it has been drawn: the average of the ones measured so
 * far, so a transcript of long replies does not open with every undrawn row at a short reply's
 * height.
 */
export function estimateHeight(measured: Iterable<number>, fallback: number): number {
  let count = 0
  let sum = 0

  for (const height of measured) {
    if (height <= 0) continue

    count += 1
    sum += height
  }

  return count === 0 ? fallback : sum / count
}
