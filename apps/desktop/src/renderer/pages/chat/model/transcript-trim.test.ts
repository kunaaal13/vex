import { describe, expect, test } from "bun:test"

import { rowAt, trimCut } from "./transcript-trim"

/** Rows 100px apart, the nth carrying seq n * 3 + 1. */
const rows = {
  offsets: Array.from({ length: 100 }, (_, index) => index * 100),
  seqs: Array.from({ length: 100 }, (_, index) => index * 3 + 1),
}

describe("rowAt", () => {
  test("finds the row a position falls in", () => {
    expect(rowAt(rows.offsets, 0)).toBe(0)
    expect(rowAt(rows.offsets, 250)).toBe(2)
    expect(rowAt(rows.offsets, 300)).toBe(3)
    expect(rowAt(rows.offsets, 1_000_000)).toBe(99)
  })
})

describe("trimCut", () => {
  test("keeps the reach above the reader and cuts at the row there", () => {
    // Reading at row 80 with 3000px kept: rows from 50 on stay.
    expect(trimCut(rows, 8000, 3000, null)).toBe(50 * 3 + 1)
  })

  test("waits until another reach has piled up above the kept one", () => {
    expect(trimCut(rows, 5999, 3000, null)).toBeNull()
    expect(trimCut(rows, 6000, 3000, null)).toBe(30 * 3 + 1)
  })

  test("never cuts a row the page holds open", () => {
    // A `?at=` pin or an outline jump to row 20 while the reader is far below it.
    expect(trimCut(rows, 8000, 3000, 20 * 3 + 1)).toBeNull()
    // A held row inside what stays does not stop the cut.
    expect(trimCut(rows, 8000, 3000, 60 * 3 + 1)).toBe(50 * 3 + 1)
  })

  test("has nothing to cut in front of the first row", () => {
    expect(trimCut({ offsets: [0], seqs: [1] }, 9000, 3000, null)).toBeNull()
  })
})
