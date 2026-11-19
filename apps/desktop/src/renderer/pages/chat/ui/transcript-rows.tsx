import { isUndefined } from "@vex/core/shared/guards"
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

import { useLatest } from "@/shared/hooks/use-latest"

const OVERSCAN = 1000
const RAPID_OVERSCAN = 250
const GAP = 20
const ROW = "data-transcript-row"
const RAPID_VIEWPORT_MS = 40
const SCROLL_SETTLE_MS = 100

/** Rapid movement can defer decorative work in rows the reader is passing. */
export const RapidTranscriptScroll = createContext(false)

/** Stable timeline identity plus the height to reserve before its first measurement. */
export interface TranscriptRow {
  key: string
  seq: number
  content: ReactNode
  /** Interactive rows keep their local state even when scrolled away. */
  keep: boolean
  estimate: number
  outline?: boolean
}

interface View {
  top: number
  height: number
  origin: number
  anchorOffset?: number | undefined
  anchor?: string | undefined
  within: number
}

function rowAt(offsets: readonly number[], top: number) {
  let lo = 0
  let hi = offsets.length

  while (lo < hi) {
    const center = (lo + hi) >>> 1

    if ((offsets[center] ?? 0) <= top) lo = center + 1
    else hi = center
  }

  return Math.max(0, lo - 1)
}

function layoutOf(
  rows: readonly TranscriptRow[],
  measured: ReadonlyMap<string, number>,
  gap: number,
) {
  const offsets: number[] = []
  const indices = new Map<string, number>()
  const marks: number[] = []
  const markOffsets: number[] = []
  let total = 0

  for (const row of rows) {
    if (row.outline) {
      marks.push(offsets.length)
      markOffsets.push(total)
    }

    indices.set(row.key, offsets.length)
    offsets.push(total)
    const size = measured.get(row.key) ?? row.estimate

    if (size > 0) total += size + gap
  }

  return { offsets, indices, marks, markOffsets, total: Math.max(0, total - gap) }
}

function originOf(scroller: HTMLElement, content: HTMLElement) {
  return (
    content.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  )
}

/** Mounts nearby messages and retains stateful rows, while spacers preserve the transcript's length. */
export function TranscriptRows({
  rows,
  scroller,
  expanded,
  reveal,
}: {
  rows: readonly TranscriptRow[]
  scroller: RefObject<HTMLElement | null>
  expanded: boolean
  reveal: number | null
}) {
  const content = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>({ top: Infinity, height: 700, origin: 0, within: 0 })
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [gap, setGap] = useState(GAP)
  const [keyboard, setKeyboard] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [focused, setFocused] = useState(false)
  const [rapid, setRapid] = useState(false)
  const selectionDrag = useRef(false)
  const restoredAnchor = useRef<{ key: string; offset: number } | null>(null)
  const virtual = !expanded && !keyboard && !selecting && !focused && rows.length >= 60
  const layout = useMemo(() => layoutOf(rows, measured, gap), [rows, measured, gap])
  const firstKey = rows[0]?.key
  const geometry = useLatest({ rows, layout })
  const scheduleView = useRef<(() => void) | null>(null)
  const lastLayout = useRef({ layout, firstKey, virtual })

  const anchor = view.anchor === undefined ? undefined : layout.indices.get(view.anchor)
  const projected =
    rapid || anchor === undefined ? view.top : (layout.offsets[anchor] ?? 0) + view.within
  const top = Number.isFinite(projected) ? projected : Math.max(0, layout.total - view.height)
  const overscan = rapid ? RAPID_OVERSCAN : OVERSCAN
  const start = virtual ? rowAt(layout.offsets, Math.max(0, top - overscan)) : 0
  const end = virtual ? rowAt(layout.offsets, top + view.height + overscan) + 1 : rows.length
  // The outline still tracks the user turn while reading a reply taller than the window.
  const mark = layout.marks[rowAt(layout.markOffsets, top)]

  useLayoutEffect(() => {
    const element = scroller.current
    const grid = content.current
    const previous = lastLayout.current

    lastLayout.current = { layout, firstKey, virtual }

    if (!element || !grid) return

    scheduleView.current?.()

    if (virtual !== previous.virtual) {
      const key = view.anchor

      if (key === undefined || view.anchorOffset === undefined) return

      const row = grid.querySelector(`[${ROW}="${CSS.escape(key)}"]`)

      if (row) {
        const offset = row.getBoundingClientRect().top - element.getBoundingClientRect().top

        element.scrollTo({
          top: element.scrollTop + offset - view.anchorOffset,
          behavior: "instant",
        })
      }

      return
    }

    if (!virtual) return

    if (previous.firstKey !== firstKey) {
      // The conversation restores the first old message on prepend. Hold its actual position
      // while the newly visible rows above it replace estimates with measurements.
      const old = previous.firstKey

      restoredAnchor.current =
        old && layout.indices.has(old) && Number.isFinite(view.top)
          ? { key: old, offset: -view.top }
          : null

      return
    }

    // A fast drag follows the scrollbar. Estimates for previously mounted rows must not pull it back.
    if (rapid) return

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

    const key = view.anchor

    if (previous.layout === layout || key === undefined || element.scrollTop <= 1) return

    const oldIndex = previous.layout.indices.get(key)
    const newIndex = layout.indices.get(key)

    if (oldIndex === undefined || newIndex === undefined) return

    const shift = (layout.offsets[newIndex] ?? 0) - (previous.layout.offsets[oldIndex] ?? 0)

    if (Math.abs(shift) >= 1)
      element.scrollTo({ top: element.scrollTop + shift, behavior: "instant" })
  }, [
    end,
    firstKey,
    layout,
    rapid,
    scroller,
    start,
    view.anchor,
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
        old.anchor === anchorKey &&
        old.anchorOffset === anchorOffset &&
        old.within === within
          ? old
          : { top: scrollTop, origin, height, anchor: anchorKey, anchorOffset, within },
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

    if (!visible && !row.keep && index !== mark && row.seq !== reveal) {
      hiddenFrom ??= index

      continue
    }

    spacer(index)
    children.push(
      <div key={row.key} data-transcript-row={row.key} className="min-w-0 empty:hidden">
        {row.content}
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
