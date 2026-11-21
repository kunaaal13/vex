import { afterEach, beforeEach, expect, jest, test } from "bun:test"

import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { createRef } from "react"

import { type TranscriptRow, TranscriptRows } from "./transcript-rows"

/** The reader has let go of the chat's end. */
const NOT_FOLLOWING = { current: false }

const frames = {
  request: globalThis.requestAnimationFrame,
  cancel: globalThis.cancelAnimationFrame,
}

// The page's frames run on the test clock, so a settle the transcript waits for can be skipped.
beforeEach(() => {
  jest.useFakeTimers()
  globalThis.requestAnimationFrame = (callback) =>
    Number(setTimeout(() => callback(performance.now()), 16))
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id)
})

afterEach(() => {
  cleanup()
  jest.useRealTimers()
  globalThis.requestAnimationFrame = frames.request
  globalThis.cancelAnimationFrame = frames.cancel
})

/** 100 rows of 230px, 20px apart: row n starts at n * 250 and carries seq n * 3 + 1. */
const ROWS: TranscriptRow[] = Array.from({ length: 100 }, (_, index) => ({
  key: `r${index}`,
  seq: index * 3 + 1,
  content: <p>Row {index}</p>,
  keep: false,
  estimate: 230,
}))

const seqOfRow = (index: number) => index * 3 + 1

/**
 * A scroller the reader has settled in at `scrollTop`, 700px tall. The page has no layout here, so
 * the scroller reports the position and the rows' box sits where that position puts it.
 */
function settledAt(
  scrollTop: number,
  { reveal = null as number | null, expanded = false, trimmable = true } = {},
) {
  const element = document.createElement("section")
  const trims: number[] = []

  Object.defineProperty(element, "clientHeight", { value: 700 })
  Object.defineProperty(element, "scrollTop", { value: scrollTop, writable: true })
  document.body.appendChild(element)

  const scroller = createRef<HTMLElement>()

  scroller.current = element
  const view = render(
    <TranscriptRows
      rows={ROWS}
      scroller={scroller}
      followingEnd={NOT_FOLLOWING}
      expanded={expanded}
      reveal={reveal}
      onTrim={trimmable ? (seq) => trims.push(seq) : undefined}
    />,
    { container: element },
  )
  const grid = element.querySelector<HTMLElement>("[data-transcript-rows]")!

  grid.getBoundingClientRect = () => new DOMRect(0, -scrollTop, 600, 0)

  // The first frame reads where the reader is.
  act(() => {
    fireEvent.scroll(element)
    jest.advanceTimersByTime(50)
  })

  return { trims, element, view }
}

/** A row that always throws while rendering. */
const Broken = () => {
  throw new Error("bad row")
}

test("a reader settled far below the start asks to drop what is out of reach", () => {
  const { trims } = settledAt(20_000)

  act(() => {
    jest.advanceTimersByTime(4_000)
  })
  expect(trims).toEqual([])
  act(() => {
    jest.advanceTimersByTime(1_500)
  })
  // 6 screens (4200px) above the reader stay: the cut keeps row 63 on.
  expect(trims).toEqual([seqOfRow(63)])
})

test("a full transcript that is not windowed still drops what is out of reach", () => {
  // Every row mounted (no windowing: a screen reader may be on, or the web app): the trim holds.
  const { trims } = settledAt(20_000, { expanded: true })

  act(() => {
    jest.advanceTimersByTime(5_500)
  })
  expect(trims).toEqual([seqOfRow(63)])
})

test("a reader near the start, or reading with find open, keeps every row", () => {
  const near = settledAt(8_000)
  // Find needs every row, so the conversation leaves `onTrim` unset while it is open.
  const finding = settledAt(20_000, { expanded: true, trimmable: false })

  act(() => {
    jest.advanceTimersByTime(10_000)
  })
  expect(near.trims).toEqual([])
  expect(finding.trims).toEqual([])
})

test("a `?at=` jump still on its way holds its row against a cut", () => {
  // The pin is row 10; the page has not scrolled to it yet.
  const { trims } = settledAt(20_000, { reveal: seqOfRow(10) })

  act(() => {
    jest.advanceTimersByTime(10_000)
  })
  expect(trims).toEqual([])
})

test("a row that throws shows a note in its place and the other rows stay", () => {
  const error = console.error

  console.error = () => undefined

  try {
    const rows: TranscriptRow[] = [
      { key: "a", seq: 1, content: <p>First</p>, keep: false, estimate: 30 },
      { key: "b", seq: 2, content: <Broken />, keep: false, estimate: 30 },
      { key: "c", seq: 3, content: <p>Third</p>, keep: false, estimate: 30 },
    ]
    const scroller = createRef<HTMLElement>()
    const view = render(
      <TranscriptRows
        rows={rows}
        scroller={scroller}
        followingEnd={NOT_FOLLOWING}
        expanded
        reveal={null}
      />,
    )

    expect(view.getByText("First")).toBeDefined()
    expect(view.getByText("Third")).toBeDefined()
    expect(view.getByRole("alert").textContent).toContain("could not be shown")
  } finally {
    console.error = error
  }
})
