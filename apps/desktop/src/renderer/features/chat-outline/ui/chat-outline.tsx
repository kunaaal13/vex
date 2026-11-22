import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { TurnTime } from "@vex/core/chat/turn-times"
import { isUndefined } from "@vex/core/shared/guards"
import { cn } from "cn"
import {
  memo,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { useLatest } from "@/shared/hooks/use-latest"
import { useMediaQuery } from "@/shared/hooks/use-media-query"
import { useNow } from "@/shared/hooks/use-now"
import { useOnChange } from "@/shared/hooks/use-on-change"
import { Bookmark } from "@/shared/ui/icons"
import { PopoverContent } from "@/shared/ui/popover"

import {
  currentTurn,
  type OutlineTurn,
  outlineMessages,
  outlineTurns,
  peekTime,
  placeOf,
  type TurnPlace,
} from "../model/outline"

/** The attribute a chat puts on each outlined message so the rail can find and watch it. */
const TURN_ATTRIBUTE = "data-turn-seq"

// Tick spacing and Gaussian sizing are adapted from Synara's MessageTrail (MIT).
// See public/licenses/synara.txt.
const TICK_SPACING = 20
const TICK_OVERSCAN = 4
const NO_PINS: ReadonlySet<number> = new Set()

/** Room left above a message the outline jumps to, under the scroller's faded top edge. */
const JUMP_OFFSET_PX = 24

/** The reading line sits 35% down the scroller; the band above it is what counts as read. */
const READING_LINE_MARGIN = "0px 0px -65% 0px"

/** A corrected landing smaller than this is left alone. */
const LAND_SLACK_PX = 4

/** Spread on an outlined message's root element so the rail can jump to and watch it. */
export function turnAnchor(seq: number) {
  return { [TURN_ATTRIBUTE]: seq }
}

const peek = PopoverPrimitive.createHandle<OutlineTurn>()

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
function jumpToTurn(
  scroller: HTMLElement,
  seq: number,
  motion: "smooth" | "instant" = "smooth",
): (() => void) | undefined {
  const target = turnElement(scroller, seq)

  if (!target) return undefined

  const still =
    motion === "instant" || window.matchMedia("(prefers-reduced-motion: reduce)").matches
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
    a.showPinMark === b.showPinMark &&
    a.loading === b.loading &&
    a.tabIndex === b.tabIndex &&
    a.index === b.index &&
    a.spacing === b.spacing &&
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
  showPinMark: boolean
  loading: boolean
  onJump: (seq: number) => void
  tabIndex: number
  index: number
  spacing: number
  onFocus: (index: number, seq: number, keyboard: boolean) => void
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
  showPinMark,
  loading,
  onJump,
  tabIndex,
  index,
  spacing,
  onFocus,
  onTogglePin,
}: BarProps) {
  return (
    <PopoverPrimitive.Trigger
      handle={peek}
      payload={turn}
      id={`conversation-mark-${turn.seq}`}
      openOnHover
      delay={80}
      closeDelay={120}
      render={
        <button
          type="button"
          aria-label={`Jump to: ${turn.ask || turn.reply}${pinned ? ", bookmarked" : ""}`}
          aria-current={active ? "true" : undefined}
          aria-disabled={loading}
          aria-keyshortcuts="B"
          data-trail-index={index}
          tabIndex={tabIndex}
          style={{ top: spacing / 2 + index * spacing, height: spacing }}
          className="group/bar absolute left-0 flex w-9 -translate-y-1/2 items-center rounded-sm outline-none focus-visible:focus-ring-inset pointer-coarse:w-11"
          onFocus={(event) =>
            onFocus(index, turn.seq, event.currentTarget.matches(":focus-visible"))
          }
          onClick={() => {
            if (!loading) onJump(turn.seq)
          }}
          onKeyDown={(event) => {
            if (
              loading ||
              event.key.toLowerCase() !== "b" ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey
            )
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
          "h-0.5 w-6 origin-left rounded-full bg-foreground transition-[transform,opacity] duration-150 ease-out group-hover/bar:opacity-60 group-focus-visible/bar:opacity-60 motion-reduce:transition-none",
          active
            ? "[transform:scaleX(0.5)] opacity-80 group-hover/bar:opacity-90 group-focus-visible/bar:opacity-90"
            : "[transform:scaleX(0.25)] opacity-35",
        )}
      />
      {pinned && showPinMark ? (
        <span aria-hidden="true" className="absolute left-8 size-1 rounded-full bg-foreground" />
      ) : null}
    </PopoverPrimitive.Trigger>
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
      <div className="flex items-start gap-2">
        <p className="line-clamp-2 min-w-0 flex-1 py-1 text-sm leading-snug font-medium break-words text-foreground">
          {turn.ask}
        </p>
        <button
          type="button"
          aria-label={pinned ? "Remove bookmark" : "Bookmark message"}
          aria-pressed={pinned}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:focus-ring motion-reduce:transition-none pointer-coarse:size-11"
          onClick={() => onTogglePin(turn.seq)}
        >
          <Bookmark
            aria-hidden="true"
            className={pinned ? "fill-current text-foreground" : ""}
            size={16}
          />
        </button>
      </div>
      {turn.reply ? (
        <p className="line-clamp-2 min-w-0 text-xs leading-normal break-words text-muted-foreground">
          {turn.reply}
        </p>
      ) : null}
      {turn.at === null ? null : (
        <time
          dateTime={new Date(turn.at).toISOString()}
          className="pt-1 text-2xs leading-normal text-muted-foreground tabular-nums"
        >
          {peekTime(turn.at, now)}
        </time>
      )}
    </>
  )
}

/**
 * A slim column of bars in the chat's left gutter: the one being read stands out, hovering or
 * focusing one peeks at it, and clicking scrolls to it.
 */
export function ChatOutline({
  outline,
  shown,
  turnTimes,
  scroller,
  atEnd,
  loading = false,
  pinned = NO_PINS,
  onTogglePin,
  onJump,
  onLoadThrough,
  onReveal,
  onOpen,
  revealSeq,
  observeWindow = false,
  marks = "turns",
}: {
  /** Every message the rail lists, in order: the chat hook merges its previews with what it holds. */
  outline: readonly ChatMessage[]
  /**
   * The messages the transcript shows. Their order decides which turn is being read, and a change
   * lands a jump that was waiting for its message to mount.
   */
  shown: readonly ChatMessage[]
  turnTimes: readonly TurnTime[]
  /** The scrolling element, holding outlined messages marked with `turnAnchor`. */
  scroller: RefObject<HTMLElement | null>
  /** The reader is at the chat's end, where the last turn is the one being read. */
  atEnd: boolean
  loading?: boolean
  pinned?: ReadonlySet<number>
  onTogglePin: (seq: number) => void
  /** Called before a jump, so a pinned-to-the-end chat lets go instead of pulling back down. */
  onJump: () => void
  onLoadThrough: (turnId: number) => Promise<boolean>
  /** Mounts a loaded turn when its transcript window has scrolled away from it. */
  onReveal?: (seq: number) => boolean
  /**
   * The reader reached for the rail (pointed at it or focused it): the time to read the outline of
   * turns outside the window. Turns it adds above keep the bar under the pointer where it was.
   */
  onOpen?: () => void
  revealSeq?: number | null
  observeWindow?: boolean
  /** Rooms can mark every message; bot chats mark user turns. */
  marks?: "turns" | "messages"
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
  const restoringFocus = useRef(false)
  const coarsePointer = useMediaQuery("(pointer: coarse)")
  const spacing = coarsePointer ? 44 : TICK_SPACING

  const turns = useMemo(
    () =>
      marks === "messages" ? outlineMessages(outline, turnTimes) : outlineTurns(outline, turnTimes),
    [outline, turnTimes, marks],
  )
  const order = useMemo(
    () =>
      shown
        .flatMap((message) =>
          marks === "messages" || message.role === "user" ? [message.firstSeq] : [],
        )
        .join(","),
    [shown, marks],
  )
  const turnIds = useMemo(
    () =>
      new Map(
        outline.flatMap((message) =>
          marks === "messages" || message.role === "user"
            ? [[message.firstSeq, message.turnId] as const]
            : [],
        ),
      ),
    [outline, marks],
  )
  const jumpState = useLatest({ turnIds, onJump, onLoadThrough, onReveal })
  const focusMark = useCallback((index: number, seq: number, keyboard: boolean) => {
    setKeyboardIndex(index)

    if (restoringFocus.current) {
      restoringFocus.current = false

      return
    }

    if (keyboard) peek.open(`conversation-mark-${seq}`)
  }, [])
  const start = Math.max(0, Math.floor((scrollTop - spacing / 2) / spacing) - TICK_OVERSCAN)
  const end = Math.min(
    turns.length,
    Math.ceil((scrollTop + viewportHeight - spacing / 2) / spacing) + TICK_OVERSCAN + 1,
  )
  const hasTurns = turns.length > 0
  const firstSeq = turns[0]?.seq
  const shownFirst = useRef(firstSeq)

  // Turns the outline read in above the rail's first move every index down by as many.
  useOnChange(firstSeq, (_next, previous) => {
    const shift = turns.findIndex((turn) => turn.seq === previous)

    if (shift > 0) setKeyboardIndex((index) => (index === null ? null : index + shift))
  })

  useLayoutEffect(() => {
    const previous = shownFirst.current
    const element = rail.current

    shownFirst.current = firstSeq

    if (!element || previous === firstSeq) return

    const shift = turns.findIndex((turn) => turn.seq === previous)

    if (shift <= 0) return

    element.scrollTop += shift * TICK_SPACING
    setScrollTop(element.scrollTop)
  }, [firstSeq, turns])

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

    const sync = () => {
      const elements = new Map<number, Element>()

      for (const element of root.querySelectorAll(`[${TURN_ATTRIBUTE}]`)) {
        const seq = Number(element.getAttribute(TURN_ATTRIBUTE))

        if (!elements.has(seq)) elements.set(seq, element)
      }

      for (const [element, seq] of seqOf) {
        if (elements.get(seq) === element) continue

        observer.unobserve(element)
        seqOf.delete(element)
        places.delete(seq)
      }

      for (const seq of seqs) {
        const element = elements.get(seq)

        if (!element || seqOf.has(element)) continue

        seqOf.set(element, seq)
        observer.observe(element)
      }
    }

    sync()

    const grid = observeWindow ? root.querySelector("[data-transcript-rows]") : null
    const mutations = grid ? new MutationObserver(sync) : null

    if (grid) mutations?.observe(grid, { childList: true })

    return () => {
      mutations?.disconnect()
      observer.disconnect()
    }
  }, [scroller, order, observeWindow])

  useEffect(() => {
    const element = scroller.current

    const seq = pending.current

    if (seq === null || !element || !turnElement(element, seq)) return

    cancelJump.current?.()
    // Measuring a just-mounted row can interrupt a smooth scroll before it reaches the target.
    cancelJump.current = jumpToTurn(element, seq, "instant")
    pending.current = null
  }, [shown, scroller, revealSeq])

  const jump = useCallback(
    (seq: number) => {
      const element = scroller.current
      const {
        turnIds: ids,
        onJump: release,
        onLoadThrough: load,
        onReveal: reveal,
      } = jumpState.current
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

      if (reveal?.(seq)) return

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

    const y = spacing / 2 + readingIndex * spacing

    if (y < element.scrollTop + spacing / 2) element.scrollTop = Math.max(0, y - spacing / 2)
    else if (y > element.scrollTop + element.clientHeight - spacing / 2)
      element.scrollTop = y - element.clientHeight + spacing / 2
  }, [readingIndex, spacing, turns.length])

  function updateTicks(event: PointerEvent<HTMLElement>) {
    if (
      event.pointerType === "touch" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return

    interacting.current = true
    const element = event.currentTarget
    const pointerY = event.clientY - element.getBoundingClientRect().top + element.scrollTop

    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      for (const button of element.querySelectorAll<HTMLElement>("[data-trail-index]")) {
        const index = Number(button.dataset.trailIndex)
        const distance = spacing / 2 + index * spacing - pointerY
        const weight = Math.exp(-(distance * distance) / (2 * (spacing * 1.5) ** 2))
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
    const y = spacing / 2 + next * spacing

    setKeyboardIndex(next)

    if (y < element.scrollTop + spacing / 2) element.scrollTop = Math.max(0, y - spacing / 2)

    if (y > element.scrollTop + element.clientHeight - spacing / 2)
      element.scrollTop = y - element.clientHeight + spacing / 2

    setScrollTop(element.scrollTop)
    requestAnimationFrame(() =>
      element.querySelector<HTMLElement>(`[data-trail-index="${next}"]`)?.focus(),
    )
  }

  if (turns.length === 0) return null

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
          "pointer-events-auto absolute top-1/2 left-2 block w-10 -translate-y-1/2 pointer-coarse:w-11 overflow-x-hidden overflow-y-auto overscroll-contain",
          loading && "opacity-60",
        )}
        style={{
          height: (spacing / 2) * 2 + (turns.length - 1) * spacing,
          maxHeight: "80%",
        }}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onPointerEnter={() => {
          interacting.current = true
          onOpen?.()
        }}
        onFocus={() => onOpen?.()}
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
          style={{ height: (spacing / 2) * 2 + (turns.length - 1) * spacing }}
        >
          {turns.slice(start, end).map((turn, offset) => {
            const index = start + offset

            return (
              <OutlineBarButton
                key={turn.seq}
                turn={turn}
                active={turn.seq === reading}
                pinned={pinned.has(turn.seq)}
                showPinMark={marks === "messages"}
                loading={loading}
                onJump={jump}
                tabIndex={index === Math.min(Math.max(focusIndex, start), end - 1) ? 0 : -1}
                index={index}
                spacing={spacing}
                onFocus={focusMark}
                onTogglePin={onTogglePin}
              />
            )
          })}
        </div>
      </div>
      <PopoverPrimitive.Root
        handle={peek}
        onOpenChange={(open, details) => {
          if (open || details.reason !== "escape-key") return

          const preview = document.querySelector('[aria-label="Message preview"]')

          restoringFocus.current = preview?.contains(document.activeElement) ?? false
        }}
      >
        {({ payload }) =>
          payload ? (
            <PopoverContent
              side="right"
              align="center"
              sideOffset={8}
              initialFocus={false}
              aria-label="Message preview"
              className="pointer-events-auto grid w-72 gap-2 rounded-lg p-3 text-start text-xs shadow-sm! transition-[opacity,translate] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] data-ending-style:-translate-x-1 data-ending-style:scale-100 data-starting-style:-translate-x-1 data-starting-style:scale-100 motion-reduce:transition-none"
            >
              <Peek turn={payload} pinned={pinned.has(payload.seq)} onTogglePin={onTogglePin} />
            </PopoverContent>
          ) : null
        }
      </PopoverPrimitive.Root>
    </div>
  )
}
