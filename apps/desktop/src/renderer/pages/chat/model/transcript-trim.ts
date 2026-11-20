/** Where each transcript row starts, in pixels, and its event seq: both ascending. */
export interface RowGeometry {
  offsets: readonly number[]
  seqs: readonly number[]
}

/** The row under `top`: the last one that starts at or above it. */
export function rowAt(offsets: readonly number[], top: number) {
  let lo = 0
  let hi = offsets.length

  while (lo < hi) {
    const center = (lo + hi) >>> 1

    if ((offsets[center] ?? 0) <= top) lo = center + 1
    else hi = center
  }

  return Math.max(0, lo - 1)
}

/**
 * Where to cut the transcript once the reader has settled at `top`: the seq of the first row to
 * keep, or null. Everything within `reach` above the reader stays; a cut waits until another
 * `reach` has piled up above that, so each one drops screens of rows rather than a row per scroll.
 * A row the page holds open (`reveal`: a `?at=` pin, an outline jump) is never cut.
 */
export function trimCut(
  { offsets, seqs }: RowGeometry,
  top: number,
  reach: number,
  reveal: number | null,
): number | null {
  if (top < 2 * reach) return null

  const index = rowAt(offsets, top - reach)
  const seq = seqs[index]

  if (index === 0 || seq === undefined) return null

  if (reveal !== null && reveal < seq) return null

  return seq
}
