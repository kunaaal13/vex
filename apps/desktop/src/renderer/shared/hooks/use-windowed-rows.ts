import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { estimateHeight, rowAt, rowLayout, visibleRows } from "@/shared/lib/row-window"

/** A row as the window needs it: a stable identity and the height it was last drawn at. */
export interface WindowedRow {
  key: string
}

/** The attribute a row's wrapper carries, so the window can measure what it drew. */
export const ROW_KEY_ATTRIBUTE = "data-row-key"

/** How far beyond the viewport a row is still mounted, so a fast scroll meets rows already there. */
const OVERSCAN_PX = 1_200

/** A row's height before any row has been drawn, in pixels: one paragraph and its gaps. */
const FALLBACK_HEIGHT = 120

/** A measured height within this many pixels of the last one is the same height. */
const SAME_HEIGHT_PX = 0.5

/** The first visible row is anchored this far from the top when a jump lands on it. */
const JUMP_OFFSET_PX = 24

const NOTHING_MEASURED: ReadonlyMap<string, number> = new Map()

/**
 * Draws only the rows a scrolling list shows: it maps each row to its height, mounts the ones in
 * and around the viewport with spacers standing in for the rest, and puts the reading position
 * back when a row above it is measured or older rows arrive.
 *
 * The list keeps its whole length from heights alone, so a transcript's first paint costs the
 * rows on screen instead of every row it holds.
 */
export function useWindowedRows({
  scroller,
  content,
  rows,
  gap,
  pin,
  expanded = false,
}: {
  /** The element that scrolls. */
  scroller: RefObject<HTMLElement | null>
  /** The element holding the rows and their spacers. */
  content: RefObject<HTMLElement | null>
  rows: readonly WindowedRow[]
  /** The gap the rows' container puts between them. */
  gap: number
  /** Following the end: the list is at its newest row, so nothing above it may move it. */
  pin: boolean
  /** Draws every row, for find-in-page, which can only reach text that is in the document. */
  expanded?: boolean
}) {
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(0)
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(NOTHING_MEASURED)
  const [version, setVersion] = useState(0)
  const [touched, setTouched] = useState(false)
  const pendingMeasure = useRef(0)

  const keys = useMemo(() => rows.map((row) => row.key), [rows])
  const indexOf = useMemo(() => new Map(keys.map((key, index) => [key, index])), [keys])

  const sizes = useMemo(() => {
    const estimate = estimateHeight(measured.values(), FALLBACK_HEIGHT)

    return keys.map((key) => measured.get(key) ?? estimate)
  }, [keys, measured])

  const layout = useMemo(() => rowLayout(sizes, gap), [sizes, gap])

  // Read the scroller's position and height, so the window follows what the reader sees.
  useEffect(() => {
    const element = scroller.current

    if (!element) return undefined

    let frame = 0

    const onScroll = () => {
      if (frame !== 0) return

      frame = requestAnimationFrame(() => {
        frame = 0
        setTouched(true)
        setTop(element.scrollTop)
      })
    }

    // Observing answers once straight away, so the first height arrives without a set in this
    // commit.
    const observer = new ResizeObserver(() => setHeight(element.clientHeight))

    observer.observe(element)
    element.addEventListener("scroll", onScroll, { passive: true })

    return () => {
      if (frame !== 0) cancelAnimationFrame(frame)

      observer.disconnect()
      element.removeEventListener("scroll", onScroll)
    }
  }, [scroller])

  // Measure what is drawn, and again whenever it changes size: a measured height replaces the
  // estimate standing in for it, and the rows below move by the difference.
  useLayoutEffect(() => {
    const element = content.current

    if (!element) return undefined

    const check = () => {
      let grown: Map<string, number> | null = null

      for (const node of element.querySelectorAll<HTMLElement>(`[${ROW_KEY_ATTRIBUTE}]`)) {
        const key = node.getAttribute(ROW_KEY_ATTRIBUTE)

        if (key === null) continue

        const size = node.getBoundingClientRect().height
        const before = measured.get(key)

        if (before !== undefined && Math.abs(before - size) < SAME_HEIGHT_PX) continue

        grown ??= new Map(measured)
        grown.set(key, size)
      }

      // A redraw a frame later, never inside this commit: a row drawn where an estimate stood
      // pulls the next row into the window, so measuring from inside the commit would nest render
      // inside render until React gives up.
      if (grown === null || pendingMeasure.current !== 0) return

      const next = grown

      pendingMeasure.current = requestAnimationFrame(() => {
        pendingMeasure.current = 0
        setMeasured(next)
        setVersion((value) => value + 1)
      })
    }

    const observer = new ResizeObserver(check)

    check()

    for (const node of element.children) observer.observe(node)

    return () => observer.disconnect()
  }, [content, keys, measured])

  useEffect(
    () => () => {
      if (pendingMeasure.current !== 0) cancelAnimationFrame(pendingMeasure.current)
    },
    [],
  )

  // Nothing has been scrolled yet: the newest rows are the ones to draw, not the oldest.
  const end = Math.max(0, layout.total - height)
  const window = expanded
    ? { start: 0, end: keys.length }
    : visibleRows({
        layout,
        top: touched ? top : end,
        height,
        overscan: OVERSCAN_PX,
      })

  // Hold the reading position when rows above it change height or older rows arrive. The scroller
  // is not moved at all when it moved itself: a jump, a scroll or the end being followed already
  // says where the reader is, and only a shift of the rows above them has to be paid back.
  const shown = useRef<{ offsets: number[]; keys: string[]; top: number } | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current
    const before = shown.current
    const at = element?.scrollTop ?? 0

    shown.current = { offsets: layout.offsets, keys, top: at }

    if (!element || !before || before.keys.length === 0) return

    const settled = Math.abs(at - before.top) <= SAME_HEIGHT_PX

    if (pin) {
      // Following the end: an estimate corrected upwards can shrink the list under the reader,
      // and the scroller then clamps them short of the newest row. Only a scroll they made is
      // theirs to keep, so the end is put back before the frame is painted.
      if (!settled) return

      if (at < element.scrollHeight - element.clientHeight) {
        element.scrollTo({ top: element.scrollHeight })
        shown.current = { offsets: layout.offsets, keys, top: element.scrollTop }
      }

      return
    }

    if (!settled) return

    const row = rowAt(before.offsets, before.top)

    if (row < 0) return

    const index = indexOf.get(before.keys[row] ?? "")

    if (index === undefined) return

    const shift = (layout.offsets[index] ?? 0) - (before.offsets[row] ?? 0)

    if (Math.abs(shift) <= SAME_HEIGHT_PX) return

    element.scrollTo({ top: Math.max(0, at + shift) })
    shown.current = { offsets: layout.offsets, keys, top: element.scrollTop }
  })

  const landing = useMemo(
    () => (key: string) => {
      const index = indexOf.get(key)

      if (index === undefined) return null

      return Math.max(0, (layout.offsets[index] ?? 0) - JUMP_OFFSET_PX)
    },
    [indexOf, layout],
  )

  /** Puts the row `key` in view, drawing it if it was not mounted, and says whether it exists. */
  function reveal(key: string) {
    const want = landing(key)

    if (want === null) return false

    scroller.current?.scrollTo({ top: want })
    setTouched(true)
    setTop(want)

    return true
  }

  const start = window.start
  const end0 = window.end
  const topPad = start === 0 ? 0 : Math.max(0, (layout.offsets[start] ?? 0) - gap)
  const bottomPad =
    end0 === 0 || end0 >= keys.length
      ? 0
      : Math.max(0, layout.total - (layout.offsets[end0 - 1] ?? 0) - (sizes[end0 - 1] ?? 0) - gap)

  return { start, end: end0, topPad, bottomPad, reveal, version }
}
