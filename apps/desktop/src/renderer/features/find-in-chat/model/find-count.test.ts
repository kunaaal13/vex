import { describe, expect, test } from "bun:test"

import { findCountLabel } from "./find-count"

describe("findCountLabel", () => {
  test("is empty before the first result", () => {
    expect(findCountLabel(null)).toBe("")
  })

  test("says when nothing matches", () => {
    expect(findCountLabel({ activeMatchOrdinal: 0, matches: 0 })).toBe("No results")
  })

  test("shows the active match out of the total", () => {
    expect(findCountLabel({ activeMatchOrdinal: 3, matches: 12 })).toBe("3 of 12")
  })
})
