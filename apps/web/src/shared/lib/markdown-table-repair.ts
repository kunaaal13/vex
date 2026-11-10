// Ported from synara apps/web/src/lib/markdownTableRepair.ts.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

// GFM rejects a whole table when the delimiter row's cell count differs from the header's,
// and the block collapses into one run-on paragraph of pipes. Models emit this often (a
// three-column header over `|---|---|`), so the delimiter row is padded or trimmed to the
// header's count before rendering. Header and body rows stay byte for byte.

const DELIMITER_CELL_REGEX = /^:?-+:?$/

const CODE_FENCE_REGEX = /^ {0,3}(`{3,}|~{3,})(.*)$/

interface FenceState {
  readonly marker: string
  readonly length: number
}

function matchCodeFence(line: string): (FenceState & { readonly info: string }) | null {
  const match = CODE_FENCE_REGEX.exec(line)

  if (!match) {
    return null
  }

  const delimiter = match[1] ?? ""

  return { marker: delimiter[0] ?? "`", length: delimiter.length, info: (match[2] ?? "").trim() }
}

function leadingIndentWidth(line: string): number {
  let width = 0

  for (const char of line) {
    if (char === " ") {
      width += 1
    } else if (char === "\t") {
      width += 4
    } else {
      break
    }
  }

  return width
}

// Splits a row the way GFM does: every unescaped pipe divides cells, and the leading and
// trailing pipes do not add empty cells.
function splitRowCells(line: string): string[] | null {
  const trimmed = line.trim()

  if (!trimmed.includes("|")) {
    return null
  }

  const cells: string[] = []

  let current = ""

  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]

    if (char === "\\" && trimmed[index + 1] === "|") {
      current += "\\|"
      index += 1
      continue
    }

    if (char === "|") {
      cells.push(current)
      current = ""
      continue
    }

    current += char
  }

  cells.push(current)

  if (trimmed.startsWith("|")) {
    cells.shift()
  }

  if (cells.length > 1 && cells.at(-1) === "") {
    cells.pop()
  }

  return cells.length > 0 ? cells : null
}

function parseDelimiterCells(line: string): string[] | null {
  const cells = splitRowCells(line)

  if (!cells) {
    return null
  }

  const trimmedCells = cells.map((cell) => cell.trim())

  return trimmedCells.every((cell) => DELIMITER_CELL_REGEX.test(cell)) ? trimmedCells : null
}

function isDelimiterOnlyRow(cells: readonly string[]): boolean {
  return cells.every((cell) => DELIMITER_CELL_REGEX.test(cell.trim()))
}

/** Rewrites malformed GFM table delimiter rows so the table renders instead of collapsing. */
export function repairMarkdownTableDelimiters(value: string): string {
  if (!value.includes("|") || !value.includes("-")) {
    return value
  }

  const lines = value.split("\n")

  let repaired = false

  let fence: FenceState | null = null

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ""

    const fenceMatch = matchCodeFence(line)

    if (fence) {
      const closesFence =
        fenceMatch !== null &&
        fenceMatch.marker === fence.marker &&
        fenceMatch.length >= fence.length &&
        fenceMatch.info === ""

      if (closesFence) {
        fence = null
      }

      continue
    }

    if (fenceMatch) {
      fence = { marker: fenceMatch.marker, length: fenceMatch.length }
      continue
    }

    if (index === 0 || leadingIndentWidth(line) >= 4) {
      continue
    }

    const delimiterCells = parseDelimiterCells(line)

    if (!delimiterCells) {
      continue
    }

    const header = lines[index - 1] ?? ""

    // Indented code and blockquotes are never the header row of this table.
    if (leadingIndentWidth(header) >= 4 || header.trimStart().startsWith(">")) {
      continue
    }

    const headerCells = splitRowCells(header)

    if (
      !headerCells ||
      isDelimiterOnlyRow(headerCells) ||
      headerCells.length === delimiterCells.length
    ) {
      continue
    }

    // A piped line above means `header` is a body row and this dashed line is content.
    const preceding = index >= 2 ? (lines[index - 2] ?? "") : ""

    if (preceding.trim() !== "" && preceding.includes("|")) {
      continue
    }

    const rebuiltCells = delimiterCells.slice(0, headerCells.length)

    while (rebuiltCells.length < headerCells.length) {
      rebuiltCells.push("---")
    }

    const indent = line.slice(0, line.length - line.trimStart().length)

    lines[index] = `${indent}| ${rebuiltCells.join(" | ")} |`
    repaired = true
  }

  return repaired ? lines.join("\n") : value
}
