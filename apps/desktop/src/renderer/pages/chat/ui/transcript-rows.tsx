import { isUndefined } from "@vex/core/utils/guards"
import {
  createContext,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { flushSync } from "react-dom"

import { useDebouncedValue } from "@/shared/hooks/use-debounced-value"
import { useLatest } from "@/shared/hooks/use-latest"

import { rowAt, trimCut } from "../model/transcript-trim"
import { RowBoundary } from "./row-boundary"

const OVERSCAN = 1000
const RAPID_OVERSCAN = 250
const GAP = 20
const ROW = "data-transcript-row"
const RAPID_VIEWPORT_MS = 40
const SCROLL_SETTLE_MS = 100
/** Rows above the window that a kept row stays mounted in, so nothing the reader is near resets. */
const KEEP_BEHIND = 200
/** The newest rows — the turn being worked with — keep their state at any scroll position. */
const KEEP_NEWEST = 16
/**
 * Content this far above the reading position is out of reach: screens of scroll before anything
 * the reader can see, so a trim there cannot move what they are looking at.
 */
const TRIM_REACH_SCREENS = 6
const TRIM_REACH_MIN_PX = 4000
/**
 * A trim waits for the reader to settle this long: never mid-scroll or mid-reply, and never in the
 * first moments of a chat someone opened to scroll back through.
 */
const TRIM_SETTLE_MS = 5000

/** Rapid movement can defer decorative work in rows the reader is passing. */
export const RapidTranscriptScroll = createContext(false)

/** Stable timeline identity plus the height to reserve before its first measurement. */
export interface TranscriptRow {
  key: string
  seq: number
  content: ReactNode
  /** Interactive rows keep their local state while they are near the window (or brand new). */
  keep: boolean
  estimate: number
  outline?: boolean
}

interface View {
  top: number
  height: number
  origin: number
  anchorOffset?: number | undefined
  /** The row the reading position is pinned to, by event seq: `TranscriptRow.seq` only grows. */
  anchor?: number | undefined
  /** That row's DOM key, which is what the mounted element is looked up by. */
  anchorKey?: string | undefined
  within: number
}

/** Where every row starts, which rows the outline marks, and each row's seq, ascending. */
interface Layout {
  offsets: number[]
  seqs: number[]
  marks: number[]
  markOffsets: number[]
  total: number
}

function layoutOf(
  rows: readonly TranscriptRow[],
  measured: ReadonlyMap<string, number>,
  gap: number,
): Layout {
  const offsets: number[] = []
  const seqs: number[] = []
  const marks: number[] = []
  const markOffsets: number[] = []
  let total = 0

  for (const row of rows) {
    if (row.outline) {
      marks.push(offsets.length)
      markOffsets.push(total)
    }

    seqs.push(row.seq)
    offsets.push(total)
    const size = measured.get(row.key) ?? row.estimate

    if (size > 0) total += size + gap
  }

  return { offsets, seqs, marks, markOffsets, total: Math.max(0, total - gap) }
}

/**
 * The row at `seq`, or undefined when no row carries it. Equal seqs resolve to the last one, as
 * the key map this replaced did.
 */
function rowOfSeq(layout: Layout, seq: number) {
  const { seqs } = layout
  let lo = 0
  let hi = seqs.length

  while (lo < hi) {
    const center = (lo + hi) >>> 1

    if ((seqs[center] ?? 0) <= seq) lo = center + 1
    else hi = center
  }

  const index = lo - 1

  return index >= 0 && seqs[index] === seq ? index : undefined
}

/** Whether the row that carried `seq` is still there: a prepend keeps it, a trim drops it. */
function survives(seq: number | undefined, layout: Layout) {
  return seq !== undefined && rowOfSeq(layout, seq) !== undefined
}

/** Scrolls so the row keyed `key` sits `offset` px below the scroller's top again. */
function holdRow(
  scroller: HTMLElement,
  grid: HTMLElement,
  key: string | undefined,
  offset: number | undefined,
) {
  if (key === undefined || offset === undefined) return

  const row = grid.querySelector(`[${ROW}="${CSS.escape(key)}"]`)

  if (!row) return

  const now = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top

  if (Math.abs(now - offset) >= 1)
    scroller.scrollTo({ top: scroller.scrollTop + now - offset, behavior: "instant" })
}

function originOf(scroller: HTMLElement, content: HTMLElement) {
  return (
    content.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  )
}

/**
 * Mounts nearby messages and retains stateful rows, while spacers preserve the transcript's length.
 * Once the reader settles far below its start, it asks `onTrim` to drop what is out of reach.
 */
export function TranscriptRows({
  rows,
  scroller,
  followingEnd,
  expanded,
  reveal,
  onTrim,
}: {
  rows: readonly TranscriptRow[]
  scroller: RefObject<HTMLElement | null>
  followingEnd: RefObject<boolean>
  expanded: boolean
  reveal: number | null
  /** Drops the rows before the one at `beforeSeq` from the model; unset never trims. */
  onTrim?: ((beforeSeq: number) => void) | undefined
}) {
  const content = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>({ top: Infinity, height: 700, origin: 0, within: 0 })
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [gap, setGap] = useState(GAP)
  const [keyboard, setKeyboard] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [focused, setFocused] = useState(false)
  const [rapid, setRapid] = useState(false)
  /** The revealed row once the window has reached it: the jump to it landed. */
  const [landed, setLanded] = useState<number | null>(null)
  const selectionDrag = useRef(false)
  const restoredAnchor = useRef<{ key: string; offset: number } | null>(null)
  // Find, selection and keyboard reading need every row, mounted and kept.
  const holding = keyboard || selecting || focused
  const virtual = !expanded && !holding && rows.length >= 60
  // Row identity is what changes a layout: a streamed reply moves no row's key, seq or outline,
  // so folding its text into the same list reuses the offsets built before it.
  const layout = useMemo(() => layoutOf(rows, measured, gap), [rows, measured, gap])
  const firstKey = rows[0]?.key
  const firstSeq = rows[0]?.seq
  const geometry = useLatest({ rows, layout })
  const scheduleView = useRef<(() => void) | null>(null)
  const lastLayout = useRef({ layout, firstKey, firstSeq, virtual })

  const anchor = view.anchor === undefined ? undefined : rowOfSeq(layout, view.anchor)
  const projected =
    rapid || anchor === undefined ? view.top : (layout.offsets[anchor] ?? 0) + view.within
  const top = Number.isFinite(projected) ? projected : Math.max(0, layout.total - view.height)
  const overscan = rapid ? RAPID_OVERSCAN : OVERSCAN
  const start = virtual ? rowAt(layout.offsets, Math.max(0, top - overscan)) : 0
  const end = virtual ? rowAt(layout.offsets, top + view.height + overscan) + 1 : rows.length
  // The outline still tracks the user turn while reading a reply taller than the window.
  const mark = layout.marks[rowAt(layout.markOffsets, top)]
  const revealRow = reveal === null ? undefined : rowOfSeq(layout, reveal)

  if (reveal !== landed && revealRow !== undefined && revealRow >= start && revealRow < end)
    setLanded(reveal)

  // A transcript at rest trims whether or not it is windowed; a caller that needs every row (find)
  // leaves `onTrim` unset. A jump still on its way holds its row; once it lands, the reader may
  // scroll on and leave it.
  const reach = Math.max(TRIM_REACH_MIN_PX, view.height * TRIM_REACH_SCREENS)
  const cut =
    onTrim && !holding && !rapid && view.anchor !== undefined
      ? trimCut(layout, top, reach, reveal === landed ? null : reveal)
      : null
  const settledCut = useDebouncedValue(cut, TRIM_SETTLE_MS)
  const trimState = useLatest({ cut, onTrim })

  useLayoutEffect(() => {
    const element = scroller.current
    const grid = content.current
    const previous = lastLayout.current

    lastLayout.current = { layout, firstKey, firstSeq, virtual }

    if (!element || !grid) return

    scheduleView.current?.()

    // The outer scroller follows growth at the end. Preserving a reading anchor here could
    // move it away from the end before its resize observer runs.
    if (followingEnd.current) return

    if (virtual !== previous.virtual) {
      holdRow(element, grid, view.anchorKey, view.anchorOffset)

      return
    }

    if (!virtual) {
      // A trim dropped the rows above the reader of a full transcript: hold the row they were
      // reading where it was on screen, whether or not the browser anchored it already.
      if (previous.firstKey !== firstKey && !survives(previous.firstSeq, layout))
        holdRow(element, grid, view.anchorKey, view.anchorOffset)

      return
    }

    // The front changed: older rows arrived (a prepend), or a trim dropped the rows that were
    // there. A prepend holds the old first row until the new ones are measured; a drop corrects
    // from the layout alone, because every row that stayed kept its measurement.
    const front = previous.firstKey !== firstKey
    const dropped = front && !survives(previous.firstSeq, layout)

    if (front && !dropped) {
      // The conversation restores the first old message on prepend. Hold its actual position
      // while the newly visible rows above it replace estimates with measurements.
      const old = previous.firstKey
      const oldSeq = previous.firstSeq

      restoredAnchor.current =
        old !== undefined && oldSeq !== undefined && Number.isFinite(view.top)
          ? { key: old, offset: -view.top }
          : null

      return
    }

    // A fast drag follows the scrollbar: estimates for previously mounted rows must not pull it
    // back. A dropped front moved every row by the same measured height, so it still corrects.
    if (rapid && !dropped) return

    if (dropped) restoredAnchor.current = null

    const held = restoredAnchor.current

    if (held) {
      const row = grid.querySelector(`[${ROW}="${CSS.escape(held.key)}"]`)

      if (!row) return

      const offset = row.getBoundingClientRect().top - element.getBoundingClientRect().top
      const shift = offset - held.offset

      if (Math.abs(shift) >= 1)
        element.scrollTo({ top: element.scrollTop + shift, behavior: "instant" })

      return
    }

    const seq = view.anchor

    if (previous.layout === layout || seq === undefined || element.scrollTop <= 1) return

    const oldIndex = rowOfSeq(previous.layout, seq)
    const newIndex = rowOfSeq(layout, seq)

    if (oldIndex === undefined || newIndex === undefined) return

    const shift = (layout.offsets[newIndex] ?? 0) - (previous.layout.offsets[oldIndex] ?? 0)

    if (Math.abs(shift) >= 1)
      element.scrollTo({ top: element.scrollTop + shift, behavior: "instant" })
  }, [
    end,
    firstKey,
    firstSeq,
    followingEnd,
    layout,
    rapid,
    scroller,
    start,
    view.anchor,
    view.anchorKey,
    view.anchorOffset,
    view.top,
    virtual,
  ])

  useEffect(() => {
    const element = scroller.current
    const grid = content.current

    if (!element || !grid) return undefined

    let frame = 0
    let previousTop: number | undefined
    let previousTime = 0
    let resume: ReturnType<typeof setTimeout> | undefined
    const read = (now: number) => {
      frame = 0
      const current = geometry.current
      const origin = originOf(element, grid)
      const position = element.scrollTop
      const scrollTop = position - origin
      const index = rowAt(current.layout.offsets, scrollTop)
      const anchorKey = current.rows[index]?.key
      const anchorSeq = current.rows[index]?.seq
      const within = scrollTop - (current.layout.offsets[index] ?? 0)
      const height = element.clientHeight
      const distance = isUndefined(previousTop) ? 0 : Math.abs(position - previousTop)
      const elapsed = Math.max(now - previousTime, 16)

      previousTop = position
      previousTime = now

      const moving = !isUndefined(resume)

      if (distance > 0 && (moving || distance * RAPID_VIEWPORT_MS > height * elapsed)) {
        if (!moving) setRapid(true)

        clearTimeout(resume)
        resume = setTimeout(() => {
          resume = undefined
          setRapid(false)
        }, SCROLL_SETTLE_MS)
      }

      const node =
        anchorKey === undefined ? null : grid.querySelector(`[${ROW}="${CSS.escape(anchorKey)}"]`)
      const anchorOffset = node
        ? node.getBoundingClientRect().top - element.getBoundingClientRect().top
        : undefined

      setView((old) =>
        old.top === scrollTop &&
        old.height === height &&
        old.origin === origin &&
        old.anchor === anchorSeq &&
        old.anchorKey === anchorKey &&
        old.anchorOffset === anchorOffset &&
        old.within === within
          ? old
          : {
              top: scrollTop,
              origin,
              height,
              anchor: anchorSeq,
              anchorKey,
              anchorOffset,
              within,
            },
      )
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(read)
    }
    let width = grid.clientWidth
    const observer = new ResizeObserver(() => {
      const nextWidth = grid.clientWidth
      const rowGap = Number.parseFloat(getComputedStyle(grid).rowGap)

      if (Number.isFinite(rowGap)) setGap(rowGap)

      if (nextWidth !== width) {
        width = nextWidth
        setMeasured(new Map())
      }

      schedule()
    })

    observer.observe(element)
    scheduleView.current = schedule
    element.addEventListener("scroll", schedule, { passive: true })
    schedule()

    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(resume)
      scheduleView.current = null
      observer.disconnect()
      element.removeEventListener("scroll", schedule)
    }
  }, [geometry, scroller])

  useEffect(() => {
    const grid = content.current

    if (!grid) return undefined

    // Rows that left the list (a trim dropped them) can never be measured again, and their
    // heights are most of what a chat left open all day keeps in this map.
    setMeasured((kept) => {
      if (kept.size <= rows.length) return kept

      const live = new Set(rows.map((row) => row.key))
      const next = new Map([...kept].filter(([key]) => live.has(key)))

      return next.size === kept.size ? kept : next
    })

    let frame = 0
    let updates = new Map<string, number>()
    const observer = new ResizeObserver((entries) => {
      for (const { target, borderBoxSize, contentRect } of entries) {
        const key = target.getAttribute(ROW)

        if (key !== null) updates.set(key, borderBoxSize[0]?.blockSize ?? contentRect.height)
      }

      if (frame !== 0) return

      frame = requestAnimationFrame(() => {
        frame = 0
        const sizes = updates

        updates = new Map()
        setMeasured((previous) => {
          let next: Map<string, number> | undefined

          for (const [key, height] of sizes) {
            const before = previous.get(key)

            if (before !== undefined && Math.abs(height - before) < 0.5) continue

            next ??= new Map(previous)
            next.set(key, height)
          }

          return next ?? previous
        })
      })
    })

    for (const node of grid.children) {
      if (node.hasAttribute(ROW)) observer.observe(node)
    }

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [start, end, rows, mark, reveal, virtual])

  // The proposal held still for the whole wait, and still stands now.
  useEffect(() => {
    const { cut: current, onTrim: trim } = trimState.current

    if (settledCut !== null && settledCut === current) trim?.(settledCut)
  }, [settledCut, trimState])

  useEffect(() => {
    const grid = content.current

    if (!grid) return undefined

    const element = scroller.current

    const selectionChanged = () => {
      const selection = window.getSelection()
      const inside =
        selection &&
        !selection.isCollapsed &&
        selection.rangeCount > 0 &&
        selection.getRangeAt(0).intersectsNode(grid)

      setSelecting(selectionDrag.current || Boolean(inside))
    }
    const startSelection = () => {
      selectionDrag.current = true
      flushSync(() => setSelecting(true))
    }
    const endSelection = () => {
      selectionDrag.current = false
      selectionChanged()
    }
    const tab = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !event.defaultPrevented) flushSync(() => setKeyboard(true))
    }
    const releaseAnchor = () => {
      restoredAnchor.current = null
    }
    const pointer = () => {
      releaseAnchor()
      setKeyboard(false)
    }

    grid.addEventListener("selectstart", startSelection)
    window.addEventListener("pointerup", endSelection)
    window.addEventListener("pointercancel", endSelection)
    document.addEventListener("selectionchange", selectionChanged)
    document.addEventListener("keydown", tab)
    document.addEventListener("pointerdown", pointer)
    document.addEventListener("keydown", releaseAnchor)
    element?.addEventListener("wheel", releaseAnchor, { passive: true })
    element?.addEventListener("touchstart", releaseAnchor, { passive: true })

    return () => {
      grid.removeEventListener("selectstart", startSelection)
      window.removeEventListener("pointerup", endSelection)
      window.removeEventListener("pointercancel", endSelection)
      document.removeEventListener("selectionchange", selectionChanged)
      document.removeEventListener("keydown", tab)
      document.removeEventListener("pointerdown", pointer)
      document.removeEventListener("keydown", releaseAnchor)
      element?.removeEventListener("wheel", releaseAnchor)
      element?.removeEventListener("touchstart", releaseAnchor)
    }
  }, [scroller])

  const children: ReactNode[] = []
  let hiddenFrom: number | null = null

  // A kept row mounts while the reader is near it (or it is brand new); further away it unmounts
  // and remounts fresh. Without this a day's coding transcript never virtualizes, and every
  // `render_html` view keeps a sandboxed document alive for as long as the chat is open.
  const keptFrom = Math.max(0, start - KEEP_BEHIND)
  const newestFrom = Math.max(0, rows.length - KEEP_NEWEST)
  const retained = (index: number, row: TranscriptRow) =>
    row.keep && ((index >= keptFrom && index < start) || index >= newestFrom)

  const spacer = (next: number) => {
    if (hiddenFrom === null) return

    const after = layout.offsets[next] ?? layout.total + gap
    const height = Math.max(0, after - (layout.offsets[hiddenFrom] ?? 0) - gap)

    children.push(
      <div
        key={`gap-${hiddenFrom}`}
        aria-hidden
        className="[overflow-anchor:none]"
        style={{ height }}
      />,
    )
    hiddenFrom = null
  }

  for (const [index, row] of rows.entries()) {
    const visible = index >= start && index < end

    if (!visible && !retained(index, row) && index !== mark && row.seq !== reveal) {
      hiddenFrom ??= index

      continue
    }

    spacer(index)
    children.push(
      <div key={row.key} data-transcript-row={row.key} className="min-w-0 empty:hidden">
        <RowBoundary>{row.content}</RowBoundary>
      </div>,
    )
  }

  spacer(rows.length)

  return (
    <div
      ref={content}
      data-transcript-rows=""
      data-transcript-windowed={virtual ? "" : undefined}
      className="grid min-w-0 grid-cols-1 gap-5 [&_[data-message-seq]]:[content-visibility:visible]"
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
    >
      <RapidTranscriptScroll value={virtual && rapid}>{children}</RapidTranscriptScroll>
    </div>
  )
}
