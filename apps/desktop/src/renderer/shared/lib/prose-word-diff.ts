// How far a prose line pair may drift before Pierre's word marks stop being worth their cost. Pierre
// runs `diffWordsWithSpace` (jsdiff's Myers) on every changed pair, on the renderer's main thread,
// and that cost grows with the pair's edit distance rather than with its length. Measured through
// Pierre on this machine: two 4,000-character paragraphs that share most of their words render in
// 0.5 ms, while a 2,500-character translation of its neighbour renders in 400 ms and one at 4,000
// characters in 1.3 s. So a pair earns a raised mark length by staying within an edit budget, and
// only the lengths the raise adds can be taken back.
//
// The budget is counted over the tokens jsdiff actually diffs, whitespace runs included: a pair whose
// words are identical but whose spacing is rewritten every other gap is a full rewrite to
// `diffWordsWithSpace` and costs what a rewrite costs, so counting words alone would admit it.
//
// Pierre compares each pair's two line lengths against one `maxLineDiffLength` per render and offers
// no per-pair hook, so the raise is one number for the file. A cheap pair longer than an expensive
// one loses its marks with it; that is the price of keeping the expensive pair off the main thread,
// and the number is the largest one that still excludes every pair that failed its budget.

import type { FileDiffMetadata } from "@pierre/diffs"

/** Pierre's cap for code, and for a prose pair whose word diff is not worth paying for. */
export const PLAIN_LINE_DIFF_LENGTH = 1000

/** The longest prose line pair Pierre marks words on. */
export const PROSE_LINE_DIFF_LENGTH = 4000

/**
 * Tokens a pair must share for every token it changed. Myers costs about one unit of work per token
 * per changed token, and a prose line carries about two tokens per word once whitespace runs count,
 * so at one in twenty-four a 4,000-character paragraph measures well under a millisecond.
 */
const TOKENS_PER_CHANGED_TOKEN = 24

/** Changed tokens even a short pair may carry, so a small edit on a short line still marks. */
const MIN_CHANGED_TOKENS = 4

/**
 * Changed tokens no pair may exceed: at 4,000 characters the diff spikes past this, and a pair
 * rewritten further reads better as a plain line diff than as a field of marks.
 */
const MAX_CHANGED_TOKENS = 32

/** jsdiff's `wordsWithSpace` tokens: a word, a whitespace run, or one other character. */
const TOKEN =
  /[A-Za-z0-9_\u00AD\u00C0-\u02FF\u1E00-\u1EFF]+|\s+|[^\sA-Za-z0-9_\u00AD\u00C0-\u02FF\u1E00-\u1EFF]/gu

/**
 * Whether a line holds prose rather than a markdown table row. A row is a table's cells, not a
 * sentence: its words are rarely worth marking, and this repo's own docs hold 79 rows over the plain
 * cap, the longest 2,304 characters.
 */
export function isProseLine(line: string): boolean {
  return !line.trimStart().startsWith("|")
}

/**
 * The line length past which Pierre stops marking a prose file's words: the raised length while
 * every changed pair over the plain one earns it, else one character under the shortest pair that
 * does not, so that pair (and only pairs at least as long) keep the plain line diff. Never under
 * `PLAIN_LINE_DIFF_LENGTH`, which is what a prose file had before the raise.
 *
 * Memoized on the diff object: a `FileDiffMetadata` is immutable, and every re-render of the same
 * file asks for the same answer.
 */
export function proseMarkLength(fileDiff: FileDiffMetadata): number {
  const known = markLengths.get(fileDiff)

  if (known !== undefined) return known

  const length = computeMarkLength(fileDiff)

  markLengths.set(fileDiff, length)

  return length
}

const markLengths = new WeakMap<FileDiffMetadata, number>()

function computeMarkLength(fileDiff: FileDiffMetadata): number {
  let length = PROSE_LINE_DIFF_LENGTH

  for (const pair of changedPairs(fileDiff)) {
    const longest = Math.max(markedLength(pair.from), markedLength(pair.to))
    const bindsCap = longest > PLAIN_LINE_DIFF_LENGTH && longest <= length

    if (bindsCap && !worthMarking(pair.from, pair.to)) length = longest - 1
  }

  return Math.max(PLAIN_LINE_DIFF_LENGTH, length)
}

/**
 * The fewest token edits that turn `from` into `to`, or null when it takes more than `most`. Myers'
 * shortest edit script, stopped at `most` diagonal steps, so the answer costs what the budget costs.
 */
export function tokenEdits(from: string[], to: string[], most: number): number | null {
  const reach = Math.min(most, from.length + to.length)
  const origin = reach + 1
  const furthest = new Int32Array(2 * reach + 3).fill(-1)

  furthest[origin + 1] = 0

  for (let edits = 0; edits <= reach; edits++) {
    for (let diagonal = -edits; diagonal <= edits; diagonal += 2) {
      const down = furthest[origin + diagonal + 1] ?? -1
      const right = furthest[origin + diagonal - 1] ?? -1
      let x = diagonal === -edits || (diagonal !== edits && right < down) ? down : right + 1
      let y = x - diagonal

      while (x < from.length && y < to.length && from[x] === to[y]) {
        x++
        y++
      }

      furthest[origin + diagonal] = x

      if (x >= from.length && y >= to.length) return edits
    }
  }

  return null
}

/** Whether a pair is cheap enough to mark: two lines of prose that changed less than their budget. */
function worthMarking(from: string, to: string): boolean {
  if (!isProseLine(from) || !isProseLine(to)) return false

  const left = tokensOf(from)
  const right = tokensOf(to)
  const shortest = Math.min(left.length, right.length)
  const budget = Math.min(
    MAX_CHANGED_TOKENS,
    Math.max(MIN_CHANGED_TOKENS, Math.floor(shortest / TOKENS_PER_CHANGED_TOKEN)),
  )

  return tokenEdits(left, right, budget) !== null
}

/** Each changed pair of lines in the diff, paired as Pierre pairs them: a change block's deletions
 * and additions line up one to one. */
function changedPairs(fileDiff: FileDiffMetadata): Array<{ from: string; to: string }> {
  const pairs: Array<{ from: string; to: string }> = []

  for (const hunk of fileDiff.hunks) {
    for (const block of hunk.hunkContent) {
      if (block.type !== "change") continue

      for (let index = 0; index < Math.min(block.deletions, block.additions); index++) {
        pairs.push({
          from: fileDiff.deletionLines[block.deletionLineIndex + index] ?? "",
          to: fileDiff.additionLines[block.additionLineIndex + index] ?? "",
        })
      }
    }
  }

  return pairs
}

/** A line's length as Pierre measures it against the cap: its trailing newline does not count. */
function markedLength(line: string): number {
  if (!line.endsWith("\n")) return line.length

  return line.endsWith("\r\n") ? line.length - 2 : line.length - 1
}

/**
 * A line's words, whitespace runs and single punctuation marks. jsdiff folds each whitespace run into
 * the token beside it rather than diffing it alone; a separate token costs one edit wherever the two
 * sides space a line differently, so the budget counts it as the edit it nearly always is.
 */
function tokensOf(line: string): string[] {
  return line.match(TOKEN) ?? []
}
