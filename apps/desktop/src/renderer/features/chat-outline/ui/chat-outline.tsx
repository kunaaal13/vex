import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"
import type { ChatMessage } from "@vex/chat/messages"
import type { TurnTime } from "@vex/chat/turn-times"
import { isUndefined } from "@vex/shared/guards"
import { cn } from "cn"
import {
  memo,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { useLatest } from "@/shared/hooks/use-latest"
import { useNow } from "@/shared/hooks/use-now"
import { Bookmark } from "@/shared/ui/icons"
import { TooltipContent } from "@/shared/ui/tooltip"

import {
  currentTurn,
  type OutlineTurn,
  outlineTurns,
  peekTime,
  placeOf,
  type TurnPlace,
} from "../model/outline"

/** The attribute a chat puts on each user message so the outline can find and watch it. */
const TURN_ATTRIBUTE = "data-turn-seq"

// Tick spacing and Gaussian sizing are adapted from Synara's MessageTrail (MIT).
// See public/licenses/synara.txt.
const TICK_SPACING = 10
const RAIL_PADDING = 12
const TICK_OVERSCAN = 4
const NO_PINS: ReadonlySet<number> = new Set()

/** Room left above a message the outline jumps to, under the scroller's faded top edge. */
const JUMP_OFFSET_PX = 24

/** The reading line sits 35% down the scroller; the band above it is what counts as read. */
const READING_LINE_MARGIN = "0px 0px -65% 0px"

/** A corrected landing smaller than this is left alone. */
const LAND_SLACK_PX = 4

/** Spread on a user message's root element so the outline can jump to it and see it. */
export function turnAnchor(seq: number) {
  return { [TURN_ATTRIBUTE]: seq }
}

const peek = TooltipPrimitive.createHandle<OutlineTurn>()

function turnElement(scroller: HTMLElement, seq: number): Element | null {
  return scroller.querySelector(`[${TURN_ATTRIBUTE}="${seq}"]`)
}

/** Where `seq`'s message would sit `JUMP_OFFSET_PX` under the scroller's top. */
function landingTop(scroller: HTMLElement, target: Element): number {
  const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top

  return scroller.scrollTop + offset - JUMP_OFFSET_PX
}

/**
 * Scrolls `seq`'s message to the top in one native scroll. Off-screen messages skip layout
 * (`content-visibility`) and may change height as the scroll reveals them, so a landing that
 * drifted is corrected once when the scroll ends.
 */
function jumpToTurn(scroller: HTMLElement, seq: number): (() => void) | undefined {
  const target = turnElement(scroller, seq)

  if (!target) return undefined

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  const top = Math.max(
    0,
    Math.min(landingTop(scroller, target), scroller.scrollHeight - scroller.clientHeight),
  )

  if (Math.abs(top - scroller.scrollTop) <= LAND_SLACK_PX) return undefined

  if (still) {
    scroller.scrollTo({ top, behavior: "instant" })

    return undefined
  }

  const controller = new AbortController()
  const cancel = () => controller.abort()

  const land = () => {
    cancel()
    const corrected = landingTop(scroller, target)

    if (Math.abs(corrected - scroller.scrollTop) > LAND_SLACK_PX) {
      scroller.scrollTo({ top: corrected, behavior: "instant" })
    }
  }

  scroller.addEventListener("scrollend", land, { once: true, signal: controller.signal })
  scroller.addEventListener("wheel", cancel, {
    once: true,
    passive: true,
    signal: controller.signal,
  })
  scroller.addEventListener("touchstart", cancel, {
    once: true,
    passive: true,
    signal: controller.signal,
  })
  scroller.addEventListener("pointerdown", cancel, {
    once: true,
    passive: true,
    signal: controller.signal,
  })
  scroller.scrollTo({ top, behavior: "smooth" })

  return cancel
}

/** Whether two renders of a bar would look and peek the same. */
function sameBar(a: BarProps, b: BarProps): boolean {
  const turn = a.turn
  const other = b.turn

  return (
    a.active === b.active &&
    a.pinned === b.pinned &&
    a.loading === b.loading &&
    a.tabIndex === b.tabIndex &&
    a.index === b.index &&
    a.onFocus === b.onFocus &&
    a.onJump === b.onJump &&
    a.onTogglePin === b.onTogglePin &&
    turn.seq === other.seq &&
    turn.ask === other.ask &&
    turn.reply === other.reply &&
    turn.at === other.at
  )
}

interface BarProps {
  turn: OutlineTurn
  active: boolean
  pinned: boolean
  loading: boolean
  onJump: (seq: number) => void
  tabIndex: number
  index: number
  onFocus: (index: number) => void
  onTogglePin: (seq: number) => void
}

/**
 * Compared by content, since the turn list is rebuilt per streamed delta: hovering, streaming and
 * scrolling re-render only the bars that changed.
 */
const OutlineBarButton = memo(function OutlineBarButton({
  turn,
  active,
  pinned,
  loading,
  onJump,
  tabIndex,
  index,
  onFocus,
  onTogglePin,
}: BarProps) {
  return (
    <TooltipPrimitive.Trigger
      handle={peek}
      payload={turn}
      delay={80}
      closeDelay={120}
      render={
        <button
          type="button"
          aria-label={`Jump to: ${turn.ask}${pinned ? ", bookmarked" : ""}`}
          aria-current={active ? "true" : undefined}
          aria-disabled={loading}
          aria-keyshortcuts="B"
          data-trail-index={index}
          tabIndex={tabIndex}
          style={{ top: RAIL_PADDING + index * TICK_SPACING }}
          className="group/bar absolute left-0 flex h-2.5 w-9 -translate-y-1/2 items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          onFocus={() => onFocus(index)}
          onClick={() => {
            if (!loading) onJump(turn.seq)
          }}
          onKeyDown={(event) => {
            if (event.key.toLowerCase() !== "b" || event.metaKey || event.ctrlKey || event.altKey)
              return

            event.preventDefault()
            onTogglePin(turn.seq)
          }}
        />
      }
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-0.5 w-7 origin-left rounded-full bg-foreground transition-[transform,opacity] duration-150 ease-out group-hover/bar:opacity-60 group-focus-visible/bar:opacity-60 motion-reduce:transition-none",
          active
            ? "[transform:scaleX(0.5)] opacity-80 group-hover/bar:opacity-90 group-focus-visible/bar:opacity-90"
            : "[transform:scaleX(0.25)] opacity-35",
        )}
      />
    </TooltipPrimitive.Trigger>
  )
}, sameBar)

/** The peek beside a bar: the user's message, the start of the reply, and when it was sent. */
function Peek({
  turn,
  pinned,
  onTogglePin,
}: {
  turn: OutlineTurn
  pinned: boolean
  onTogglePin: (seq: number) => void
}) {
  const now = useNow(60_000)

  return (
    <>
      <div className="flex items-start gap-3">
        <p className="line-clamp-2 min-w-0 flex-1 text-foreground">{turn.ask}</p>
        <button
          type="button"
          aria-label={pinned ? "Remove bookmark" : "Bookmark message"}
          aria-pressed={pinned}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
          onClick={() => onTogglePin(turn.seq)}
        >
          <Bookmark
            aria-hidden="true"
            className={pinned ? "fill-current text-foreground" : ""}
            size={16}
          />
        </button>
      </div>
      {turn.reply ? <p className="truncate text-muted-foreground">{turn.reply}</p> : null}
      {turn.at === null ? null : (
        <time
          dateTime={new Date(turn.at).toISOString()}
          className="shrink-0 pt-px text-2xs text-muted-foreground tabular-nums"
        >
          {peekTime(turn.at, now)}
        </time>
      )}
    </>
  )
}

/**
 * A slim column of bars in the chat's left gutter, one per user message: the one being read stands
 * out, hovering one peeks at it, clicking scrolls to it. Hidden when the chat is too narrow for a
 * gutter or has fewer than two messages from the user.
 */
export function ChatOutline({
  messages,
  trailMessages,
  turnTimes,
  scroller,
  atEnd,
  loading = false,
  pinned = NO_PINS,
  onTogglePin,
  onJump,
  onLoadThrough,
}: {
  messages: readonly ChatMessage[]
  trailMessages: readonly ChatMessage[]
  turnTimes: readonly TurnTime[]
  /** The chat's scrolling element, holding the user messages marked with `turnAnchor`. */
  scroller: RefObject<HTMLElement | null>
  /** The reader is at the chat's end, where the last turn is the one being read. */
  atEnd: boolean
  loading?: boolean
  pinned?: ReadonlySet<number>
  onTogglePin: (seq: number) => void
  /** Called before a jump, so a pinned-to-the-end chat lets go instead of pulling back down. */
  onJump: () => void
  onLoadThrough: (turnId: number) => Promise<boolean>
}) {
  const [current, setCurrent] = useState<number | undefined>(undefined)
  const pending = useRef<number | null>(null)
  const cancelJump = useRef<(() => void) | undefined>(undefined)
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(320)
  const rail = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const interacting = useRef(false)

  const combined = useMemo(() => {
    const all = new Map(trailMessages.map((message) => [message.firstSeq, message]))

    for (const message of messages) all.set(message.firstSeq, message)

    return [...all.values()].toSorted((a, b) => a.firstSeq - b.firstSeq)
  }, [messages, trailMessages])
  const turns = useMemo(() => outlineTurns(combined, turnTimes), [combined, turnTimes])
  const loadedTurns = useMemo(() => outlineTurns(messages, turnTimes), [messages, turnTimes])
  const order = loadedTurns.map((turn) => turn.seq).join(",")
  const turnIds = useMemo(
    () =>
      new Map(
        combined
          .filter((message) => message.role === "user")
          .map((message) => [message.firstSeq, message.turnId]),
      ),
    [combined],
  )
  const jumpState = useLatest({ turnIds, onJump, onLoadThrough })
  const start = Math.max(0, Math.floor((scrollTop - RAIL_PADDING) / TICK_SPACING) - TICK_OVERSCAN)
  const end = Math.min(
    turns.length,
    Math.ceil((scrollTop + viewportHeight - RAIL_PADDING) / TICK_SPACING) + TICK_OVERSCAN + 1,
  )
  const hasTurns = turns.length > 1

  useEffect(() => {
    const element = rail.current

    if (!element) return undefined

    const observer = new ResizeObserver(() => setViewportHeight(element.clientHeight))

    observer.observe(element)
    setViewportHeight(element.clientHeight)

    return () => observer.disconnect()
  }, [hasTurns])

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current)
      cancelJump.current?.()
    },
    [],
  )

  useEffect(() => {
    const root = scroller.current

    if (!root || !order) return undefined

    const seqs = order.split(",").map(Number)
    const places = new Map<number, TurnPlace>()
    const seqOf = new Map<Element, number>()

    // The observer hands over rects it already measured, so reading them forces no layout.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const seq = seqOf.get(entry.target)
          const rootTop = entry.rootBounds?.top ?? 0

          if (!isUndefined(seq)) {
            places.set(seq, placeOf(entry.isIntersecting, entry.boundingClientRect.top, rootTop))
          }
        }

        setCurrent(currentTurn(seqs, places))
      },
      // The band above the reading line: a message counts once its top has passed that line.
      { root, rootMargin: READING_LINE_MARGIN },
    )

    for (const seq of seqs) {
      const element = turnElement(root, seq)

      if (element) {
        seqOf.set(element, seq)
        observer.observe(element)
      }
    }

    return () => observer.disconnect()
  }, [scroller, order])

  useEffect(() => {
    const element = scroller.current

    const seq = pending.current

    if (seq === null || !element || !turnElement(element, seq)) return

    cancelJump.current?.()
    cancelJump.current = jumpToTurn(element, seq)
    pending.current = null
  }, [messages, scroller])

  const jump = useCallback(
    (seq: number) => {
      const element = scroller.current
      const { turnIds: ids, onJump: release, onLoadThrough: load } = jumpState.current
      const turnId = ids.get(seq)

      if (!element || isUndefined(turnId)) return

      release()
      cancelJump.current?.()
      pending.current = null

      if (turnElement(element, seq)) {
        cancelJump.current = jumpToTurn(element, seq)

        return
      }

      pending.current = seq
      void load(turnId).then((loaded) => {
        if (!loaded && pending.current === seq) pending.current = null
      })
    },
    [scroller, jumpState],
  )

  const reading = atEnd ? turns.at(-1)?.seq : current
  const readingIndex = Math.max(
    0,
    turns.findIndex((turn) => turn.seq === reading),
  )
  const focusIndex = keyboardIndex ?? readingIndex

  useEffect(() => {
    const element = rail.current

    if (!element || interacting.current || element.contains(document.activeElement)) return

    const y = RAIL_PADDING + readingIndex * TICK_SPACING

    if (y < element.scrollTop + RAIL_PADDING) element.scrollTop = Math.max(0, y - RAIL_PADDING)
    else if (y > element.scrollTop + element.clientHeight - RAIL_PADDING)
      element.scrollTop = y - element.clientHeight + RAIL_PADDING
  }, [readingIndex, turns.length])

  function updateTicks(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return

    interacting.current = true
    const element = event.currentTarget
    const pointerY = event.clientY - element.getBoundingClientRect().top + element.scrollTop

    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      for (const button of element.querySelectorAll<HTMLElement>("[data-trail-index]")) {
        const index = Number(button.dataset.trailIndex)
        const distance = RAIL_PADDING + index * TICK_SPACING - pointerY
        const weight = Math.exp(-(distance * distance) / (2 * (TICK_SPACING * 1.5) ** 2))
        const mark = button.querySelector<HTMLElement>("span")

        if (mark) mark.style.transform = `scaleX(${0.25 + 0.75 * weight})`
      }
    })
  }

  function resetTicks() {
    interacting.current = false
    cancelAnimationFrame(frame.current)

    for (const mark of rail.current?.querySelectorAll<HTMLElement>("[data-trail-index] > span") ??
      [])
      mark.style.transform = ""
  }

  function moveFocus(index: number) {
    const element = rail.current

    if (!element) return

    const next = Math.max(0, Math.min(turns.length - 1, index))
    const y = RAIL_PADDING + next * TICK_SPACING

    setKeyboardIndex(next)

    if (y < element.scrollTop + RAIL_PADDING) element.scrollTop = Math.max(0, y - RAIL_PADDING)

    if (y > element.scrollTop + element.clientHeight - RAIL_PADDING)
      element.scrollTop = y - element.clientHeight + RAIL_PADDING

    setScrollTop(element.scrollTop)
    requestAnimationFrame(() =>
      element.querySelector<HTMLElement>(`[data-trail-index="${next}"]`)?.focus(),
    )
  }

  if (turns.length < 2) return null

  return (
    <div className="@container pointer-events-none absolute inset-0">
      <div
        ref={rail}
        role="toolbar"
        tabIndex={-1}
        aria-orientation="vertical"
        aria-busy={loading}
        aria-label="Conversation outline"
        className={cn(
          "pointer-events-auto absolute top-1/2 left-2 hidden w-10 -translate-y-1/2 overflow-x-hidden overflow-y-auto overscroll-contain @min-[52rem]:block",
          loading && "opacity-60",
        )}
        style={{
          height: RAIL_PADDING * 2 + (turns.length - 1) * TICK_SPACING,
          maxHeight: "80%",
        }}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onPointerEnter={() => {
          interacting.current = true
        }}
        onPointerMove={updateTicks}
        onPointerLeave={resetTicks}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault()
            moveFocus(focusIndex + 1)
          }

          if (event.key === "ArrowUp") {
            event.preventDefault()
            moveFocus(focusIndex - 1)
          }

          if (event.key === "Home") {
            event.preventDefault()
            moveFocus(0)
          }

          if (event.key === "End") {
            event.preventDefault()
            moveFocus(turns.length - 1)
          }
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardIndex(null)
        }}
      >
        <div
          className="relative"
          style={{ height: RAIL_PADDING * 2 + (turns.length - 1) * TICK_SPACING }}
        >
          {turns.slice(start, end).map((turn, offset) => {
            const index = start + offset

            return (
              <OutlineBarButton
                key={turn.seq}
                turn={turn}
                active={turn.seq === reading}
                pinned={pinned.has(turn.seq)}
                loading={loading}
                onJump={jump}
                tabIndex={index === Math.min(Math.max(focusIndex, start), end - 1) ? 0 : -1}
                index={index}
                onFocus={setKeyboardIndex}
                onTogglePin={onTogglePin}
              />
            )
          })}
        </div>
      </div>
      <TooltipPrimitive.Root handle={peek}>
        {({ payload }) =>
          payload ? (
            <TooltipContent
              side="right"
              align="center"
              sideOffset={10}
              className="pointer-events-auto grid w-64 max-w-none gap-1 rounded-xl p-2.5 text-left text-pretty transition-[opacity,translate] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] data-ending-style:-translate-x-1 data-ending-style:scale-100 data-starting-style:-translate-x-1 data-starting-style:scale-100 motion-reduce:transition-none"
            >
              <Peek turn={payload} pinned={pinned.has(payload.seq)} onTogglePin={onTogglePin} />
            </TooltipContent>
          ) : null
        }
      </TooltipPrimitive.Root>
    </div>
  )
}
