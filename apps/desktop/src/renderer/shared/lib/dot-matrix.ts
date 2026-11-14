// Dot-matrix figures in the lockup's style: round dots on a square grid, the way "vex" is drawn.
// Only lit dots are drawn, exactly as in the logo. The geometry comes out as data so React can
// draw real <path> elements; `dotMatrix` returns the same drawing as SVG markup for anything else.

/** A glyph: one string per row, `#` for a lit dot and `.` for a dark one. */
type Glyph = readonly string[]

/** Every glyph is seven rows tall; the width varies by glyph. */
const ROWS = 7

const RADIUS = 0.44

/** Two half-circle arcs from the dot's left edge draw it as one path segment. */
const ARC = `a${RADIUS} ${RADIUS} 0 1 0 ${RADIUS * 2} 0a${RADIUS} ${RADIUS} 0 1 0 ${-RADIUS * 2} 0`

const GLYPHS: Record<string, Glyph> = {
  "0": [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  // Narrow, like the logo's proportional face, so "150" does not gape.
  "1": [".#", "##", ".#", ".#", ".#", ".#", ".#"],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."],
  ":": [".", ".", "#", ".", "#", ".", "."],
  // Capitals, for short labels: the same 5 × 7 cell as the figures.
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####"],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: ["###", ".#.", ".#.", ".#.", ".#.", ".#.", "###"],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "#.#.#", ".#.#."],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  " ": ["..", "..", "..", "..", "..", "..", ".."],
  "·": [".", ".", ".", "#", ".", ".", "."],
}

/** Which face the text is set in: figures take the silver gradient, labels the text colour. */
export type DotKind = "figure" | "label"

/** A lit dot's centre, in cell units from the drawing's top left. */
export interface Dot {
  x: number
  y: number
}

/** A drawing: its size in cells and the centre of every lit dot. */
export interface DotDrawing {
  width: number
  height: number
  dots: readonly Dot[]
}

/** Two decimals: the arc endpoints land on hundredths, and the markup stays short. */
const round = (n: number) => Math.round(n * 100) / 100

/**
 * The lit dots of `text`, one empty column between glyphs. A character with no glyph is skipped
 * rather than thrown on: this runs during render, where a throw takes down the route, and a
 * missing glyph in a label is not worth that.
 */
export function dotMatrixGeometry(text: string, kind: DotKind = "figure"): DotDrawing {
  const dots: Dot[] = []
  let left = 0

  for (const char of kind === "label" ? text.toUpperCase() : text) {
    const glyph = GLYPHS[char]

    // A character with no glyph keeps its column, so the drawing stays aligned with the text it
    // names. Closing the gap would make "1%2" draw as "12" while the accessible name still reads
    // "1%2".
    if (!glyph) {
      left += 2

      continue
    }

    let width = 0

    for (const [row, cells] of glyph.entries()) {
      width = Math.max(width, cells.length)

      for (let col = 0; col < cells.length; col += 1) {
        if (cells[col] === "#") dots.push({ x: left + col + 0.5, y: row + 0.5 })
      }
    }

    left += width + 1
  }

  // Empty text has no trailing column to drop; a negative width would make the viewBox invalid.
  return { width: Math.max(left - 1, 0), height: ROWS, dots }
}

/** The `d` for one dot: an arc pair starting at its left edge. */
export function dotArc(dot: Dot): string {
  return `M${round(dot.x - RADIUS)} ${dot.y}${ARC}`
}

/** The `d` for a run of dots: one subpath per dot, nothing for the dark cells. */
export function dotPath(dots: readonly Dot[]): string {
  let d = ""

  for (const dot of dots) {
    d += dotArc(dot)
  }

  return d
}

let serial = 0

/** `text` as dot-matrix SVG markup; `figure` takes the silver gradient, `label` the text colour. */
export function dotMatrix(text: string, kind: DotKind = "figure"): string {
  const { width, height, dots } = dotMatrixGeometry(text, kind)
  const d = dotPath(dots)
  const open =
    `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"` +
    ` aria-hidden="true">`

  if (kind === "label") return `${open}<path fill="currentColor" d="${d}"/></svg>`

  // A counter rather than a random id: the markup is a string, so nothing else can dedupe it.
  const id = `dots-${(serial += 1)}`

  return (
    open +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" style="stop-color:var(--dot-top)"/>` +
    `<stop offset="1" style="stop-color:var(--dot-bottom)"/>` +
    `</linearGradient></defs>` +
    `<path fill="url(#${id})" d="${d}"/>` +
    `</svg>`
  )
}
