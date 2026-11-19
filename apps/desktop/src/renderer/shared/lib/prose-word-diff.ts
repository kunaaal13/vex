import type { FileDiffMetadata } from "@pierre/diffs"
import { diffWordsWithSpace, wordsWithSpaceDiff } from "diff"

/** Pierre's default cap for code. */
export const PLAIN_LINE_DIFF_LENGTH = 1000

/** The longest prose line pair Pierre marks words on. */
export const PROSE_LINE_DIFF_LENGTH = 4000

// The total tokens also bound the worst possible edit distance of a short pair.
const MAX_SHORT_PAIR_TOKENS = 96
const TOKENS_PER_CHANGED_TOKEN = 24
const MIN_CHANGED_TOKENS = 4
const MAX_CHANGED_TOKENS = 32

/** Whether a line holds prose rather than a Markdown table row. */
export function isProseLine(line: string): boolean {
  return !line.trimStart().startsWith("|")
}

const markLengths = new WeakMap<FileDiffMetadata, number>()

/** Bound Pierre's word diff to pairs that fit both the line length and edit budgets. */
export function proseMarkLength(fileDiff: FileDiffMetadata): number {
  const known = markLengths.get(fileDiff)

  if (known !== undefined) return known

  const length = computeMarkLength(fileDiff)

  markLengths.set(fileDiff, length)

  return length
}

function computeMarkLength(fileDiff: FileDiffMetadata): number {
  let length = PROSE_LINE_DIFF_LENGTH

  // Pierre matches the additions and deletions in each block in order. Its limit applies to
  // the entire file, so a rejected pair lowers the limit to one under that pair's length.
  for (const hunk of fileDiff.hunks) {
    for (const block of hunk.hunkContent) {
      if (block.type !== "change") continue

      for (let index = 0; index < Math.min(block.deletions, block.additions); index++) {
        const from = withoutNewline(fileDiff.deletionLines[block.deletionLineIndex + index] ?? "")
        const to = withoutNewline(fileDiff.additionLines[block.additionLineIndex + index] ?? "")
        const longest = Math.max(from.length, to.length)

        if (longest <= length && !worthMarking(from, to, longest)) length = longest - 1
      }
    }
  }

  return length
}

function worthMarking(from: string, to: string, longest: number): boolean {
  if (longest > PLAIN_LINE_DIFF_LENGTH && (!isProseLine(from) || !isProseLine(to))) return false

  const left = wordsWithSpaceDiff.tokenize(from).length
  const right = wordsWithSpaceDiff.tokenize(to).length

  if (left + right <= MAX_SHORT_PAIR_TOKENS) return true

  const shortest = Math.min(left, right)
  const budget = Math.min(
    MAX_CHANGED_TOKENS,
    Math.max(MIN_CHANGED_TOKENS, Math.floor(shortest / TOKENS_PER_CHANGED_TOKEN)),
  )

  // Use the same tokenizer and edit distance as Pierre, with a limit on the search.
  return Boolean(diffWordsWithSpace(from, to, { maxEditLength: budget }))
}

/** Pierre measures and diffs lines without their trailing newline. */
function withoutNewline(line: string): string {
  if (line.endsWith("\r\n")) return line.slice(0, -2)

  return line.endsWith("\n") ? line.slice(0, -1) : line
}
