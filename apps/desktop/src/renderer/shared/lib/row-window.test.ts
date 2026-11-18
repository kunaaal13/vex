import { expect, test } from "bun:test"

import { estimateHeight, rowAt, rowLayout, visibleRows } from "./row-window"

test("offsets place each row after the one before it, with the gap between", () => {
  const layout = rowLayout([100, 50, 20], 20)

  expect(layout.offsets).toEqual([0, 120, 190])
  // Three rows and the two gaps between them, no gap past the last row.
  expect(layout.total).toBe(210)
})

test("an empty list has no rows and no height", () => {
  const layout = rowLayout([], 20)

  expect(layout.offsets).toEqual([])
  expect(layout.total).toBe(0)
})

test("a gap between every pair is not counted past the last row", () => {
  expect(rowLayout([10], 20).total).toBe(10)
})

test("rowAt finds the row a position falls in, and -1 above the list", () => {
  const { offsets } = rowLayout([100, 50, 20], 20)

  expect(rowAt(offsets, -1)).toBe(-1)
  expect(rowAt(offsets, 0)).toBe(0)
  expect(rowAt(offsets, 119)).toBe(0)
  expect(rowAt(offsets, 120)).toBe(1)
  expect(rowAt(offsets, 189)).toBe(1)
  expect(rowAt(offsets, 1_000)).toBe(2)
})

test("the visible window starts above the viewport and stops one row past it", () => {
  const sizes = Array.from({ length: 100 }, () => 100)
  const layout = rowLayout(sizes, 20)

  const window = visibleRows({ layout, top: 0, height: 800, overscan: 240 })

  expect(window.start).toBe(0)
  // 800 + 240 = 1040 → row 8 starts at 960, row 9 at 1080, so the window opens one past it.
  expect(window.end).toBe(10)
})

test("the visible window inside a long list holds only the rows around the viewport", () => {
  const sizes = Array.from({ length: 1_000 }, () => 100)
  const layout = rowLayout(sizes, 20)

  const window = visibleRows({ layout, top: 5_000, height: 800, overscan: 240 })

  expect(window.start).toBe(39)
  expect(window.end - window.start).toBeLessThan(20)
})

test("the window at the end of the list never runs past it", () => {
  const layout = rowLayout(
    Array.from({ length: 10 }, () => 100),
    20,
  )
  const window = visibleRows({ layout, top: layout.total - 200, height: 200, overscan: 400 })

  expect(window.end).toBe(10)
  // 400px of overscan reaches back over four rows from the last screenful.
  expect(window.start).toBe(4)
})

test("an unmeasured row is estimated from the rows already drawn", () => {
  expect(estimateHeight([100, 300], 60)).toBe(200)
  // Nothing measured yet: the fallback stands until a row is drawn.
  expect(estimateHeight([], 60)).toBe(60)
  expect(estimateHeight([0, 0], 60)).toBe(60)
})
