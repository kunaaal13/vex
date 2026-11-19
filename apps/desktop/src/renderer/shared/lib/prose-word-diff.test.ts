import { expect, test } from "bun:test"

import { type FileDiffMetadata, parseDiffFromFile } from "@pierre/diffs"
import { preloadFileDiff } from "@pierre/diffs/ssr"

import {
  isProseLine,
  PLAIN_LINE_DIFF_LENGTH,
  PROSE_LINE_DIFF_LENGTH,
  proseMarkLength,
  tokenEdits,
} from "./prose-word-diff"

const PARAGRAPH =
  "The pane keeps the drawer open while the agent writes files into the workspace, and the tool call " +
  "returns a summary the renderer folds into the transcript before the next turn begins. Edits arrive " +
  "as patches, the panel parses them once, and each file keeps its own fold state so a reader can move " +
  "between files without losing their place in the previous one. A view belongs to one slice and is " +
  "reached only through its entry files, and a service stays clear of effects so a test can drive it. " +
  "Changes come in as patches, the window reads them once, and every file keeps its own fold state, so " +
  "a reader can move between files without losing the place they had in the one before it."

const TRANSLATION =
  "Die Schublade bleibt offen, während der Agent Dateien in den Arbeitsbereich schreibt, und der " +
  "Werkzeugaufruf gibt eine Zusammenfassung zurück, die der Renderer in das Transkript einfügt, bevor " +
  "die nächste Runde beginnt. Änderungen kommen als Patches an, das Fenster liest sie einmal ein, und " +
  "jede Datei behält ihren eigenen Faltzustand, damit ein Leser zwischen Dateien wechseln kann, ohne " +
  "die Stelle in der vorigen zu verlieren. Jede Ansicht gehört einem Bereich, der nur über seine " +
  "Einstiegsdateien erreichbar ist, und ein Dienst bleibt frei von Ein- und Ausgabe, damit ein Test " +
  "ihn ohne Netzwerk prüfen kann."

/** A paragraph of exactly `length` characters, cut at a word boundary. */
function paragraph(length: number): string {
  let text = PARAGRAPH

  while (text.length < length) text += ` ${PARAGRAPH}`

  const cut = text.lastIndexOf(" ", length)

  return text.slice(0, cut > 0 ? cut : length)
}

/** A translation of the paragraph, long enough to fill `length`. */
function hostile(length: number): string {
  let text = TRANSLATION

  while (text.length < length) text += ` ${TRANSLATION}`

  return text.slice(0, length)
}

/** The same paragraph with a space doubled at every other gap, and nothing else changed. */
function respaced(text: string): string {
  let out = ""
  let flip = true

  for (const character of text) {
    out += character

    if (character === " ") {
      if (flip) out += " "

      flip = !flip
    }
  }

  return out.slice(0, text.length)
}

/** The same paragraph with every `every`-th word replaced by a word neither line otherwise holds. */
function rewritten(text: string, every: number): string {
  return text
    .split(" ")
    .map((word, index) => (index % every === 0 ? `qw${index}z` : word))
    .join(" ")
}

function fileDiffOf(from: string, to: string): FileDiffMetadata {
  return parseDiffFromFile(
    { name: "docs/x.md", contents: `${from}\n` },
    { name: "docs/x.md", contents: `${to}\n` },
  )
}

async function render(
  fileDiff: FileDiffMetadata,
  maxLineDiffLength = proseMarkLength(fileDiff),
): Promise<number> {
  const started = performance.now()

  await preloadFileDiff({
    fileDiff,
    options: {
      lineDiffType: "word-alt",
      maxLineDiffLength,
      diffStyle: "unified",
      disableFileHeader: true,
    },
  })

  return performance.now() - started
}

test("a paragraph edited in place keeps word marks past the plain cap", () => {
  const markLength = proseMarkLength(
    fileDiffOf(paragraph(2500), paragraph(2500).replace(" the ", " that ")),
  )

  expect(markLength).toBe(PROSE_LINE_DIFF_LENGTH)
})

test("a token edit count stops at the budget it is given", () => {
  const words = ["The", "pane", "keeps", "the", "drawer", "open"]

  expect(tokenEdits(words, words, 4)).toBe(0)
  expect(tokenEdits(words, [...words, "wide"], 4)).toBe(1)
  expect(tokenEdits(["a", "b", "c"], ["x", "y", "z"], 4)).toBeNull()
})

test("a markdown table row is not prose", () => {
  const row = `| ${"cell ".repeat(400)}|`

  expect(isProseLine(row)).toBe(false)
  expect(isProseLine("    | indented | row |")).toBe(false)
  expect(isProseLine(PARAGRAPH)).toBe(true)
})

test("a markdown table row over the plain cap keeps the plain line diff", () => {
  const row = `| ${"cell ".repeat(400)}|`
  const edited = row.replace("cell", "value")
  const markLength = proseMarkLength(fileDiffOf(row, edited))

  expect(row.length).toBeGreaterThan(PLAIN_LINE_DIFF_LENGTH)
  expect(markLength).toBeLessThan(Math.max(row.length, edited.length))
})

test("a rewritten paragraph takes the raised mark length back", () => {
  const paragraphText = paragraph(2500)
  const markLength = proseMarkLength(fileDiffOf(paragraphText, rewritten(paragraphText, 3)))

  expect(markLength).toBeLessThan(PROSE_LINE_DIFF_LENGTH)
})

test("a whitespace-only rewrite is refused the raised mark length", () => {
  const from = paragraph(2000)
  const to = respaced(from)
  const markLength = proseMarkLength(fileDiffOf(from, to))

  expect(to.length).toBeGreaterThan(PLAIN_LINE_DIFF_LENGTH)
  expect(markLength).toBeLessThan(Math.min(from.length, to.length))
})

test("a hostile pair keeps the plain line diff", () => {
  const from = paragraph(2500)
  const fileDiff = fileDiffOf(from, hostile(2500))

  expect(proseMarkLength(fileDiff)).toBeLessThan(Math.min(from.length, hostile(2500).length))
})

test("an admitted pair pays a few milliseconds for its word marks", async () => {
  const from = paragraph(4000)
  const fileDiff = fileDiffOf(from, from.replace(" the ", " that "))

  expect(proseMarkLength(fileDiff)).toBe(PROSE_LINE_DIFF_LENGTH)

  await render(fileDiffOf("Short prose.", "Other prose."))
  const plain = await render(fileDiff, PLAIN_LINE_DIFF_LENGTH)
  const marked = await render(fileDiff)

  expect(marked - plain).toBeLessThan(50)
})
