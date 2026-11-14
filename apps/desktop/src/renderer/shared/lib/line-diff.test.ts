import { expect, test } from "bun:test"

import { fileDiffRows } from "./line-diff"

test("a file diff keeps context around changes and folds the rest", () => {
  const before = Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n")
  const after = before.replace("line 10", "line ten")
  const { rows, stat } = fileDiffRows(before, after, 2)

  expect(stat).toEqual({ added: 1, removed: 1 })
  expect(rows.map((row) => row.kind)).toEqual([
    "fold",
    "same",
    "same",
    "removed",
    "added",
    "same",
    "same",
    "fold",
  ])
})

test("a new file is all added", () => {
  expect(fileDiffRows(null, "a\nb").stat).toEqual({ added: 2, removed: 0 })
})
