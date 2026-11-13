import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"
import type { ChatMessage } from "@kriyabot/chat/messages"
import type { TurnTime } from "@kriyabot/chat/turn-times"
import { isUndefined } from "@kriyabot/shared/guards"
import { cn } from "cn"
import { memo, type RefObject, useCallback, useEffect, useMemo, useState } from "react"

import { useNow } from "@/shared/hooks/use-now"
import { TooltipContent } from "@/shared/ui/tooltip"

import {
  condenseTurns,
  currentTurn,
  type OutlineBar,
  outlineTurns,
  peekTime,
  placeOf,
  type TurnPlace,
} from "../model/outline"

/** The attribute a chat puts on each user message so the outline can find and watch it. */
const TURN_ATTRIBUTE = "data-turn-seq"

/** Never more bars than this; past it neighbouring turns share a bar, so the column fits. */
const MAX_BARS = 24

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

const peek = TooltipPrimitive.createHandle<OutlineBar>()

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
function jumpToTurn(scroller: HTMLElement, seq: number) {
  const target = turnElement(scroller, seq)

  if (!target) return

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches

  scroller.scrollTo({ top: landingTop(scroller, target), behavior: still ? "instant" : "smooth" })

  if (still) return

  const land = () => {
    const top = landingTop(scroller, target)

    if (Math.abs(top - scroller.scrollTop) > LAND_SLACK_PX) {
      scroller.scrollTo({ top, behavior: "instant" })
    }
  }

  scroller.addEventListener("scrollend", land, { once: true })
}

/** Whether two renders of a bar would look and peek the same. */
function sameBar(a: BarProps, b: BarProps): boolean {
  const { turn, seqs } = a.bar
  const other = b.bar

  return (
    a.active === b.active &&
    a.onJump === b.onJump &&
    turn.seq === other.turn.seq &&
    turn.ask === other.turn.ask &&
    turn.reply === other.turn.reply &&
    turn.at === other.turn.at &&
    seqs.length === other.seqs.length
  )
}

interface BarProps {
  bar: OutlineBar
  active: boolean
  onJump: (seq: number) => void
}

/**
 * Compared by content, since the turn list is rebuilt per streamed delta: hovering, streaming and
 * scrolling re-render only the bars that changed.
 */
const OutlineBarButton = memo(function OutlineBarButton({ bar, active, onJump }: BarProps) {
  return (
    <TooltipPrimitive.Trigger
      handle={peek}
      payload={bar}
      delay={80}
      closeDelay={120}
      render={
        <button
          type="button"
          aria-label={`Jump to: ${bar.turn.ask}`}
          className="group/bar flex h-2 w-9 items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          onClick={() => onJump(bar.turn.seq)}
        />
      }
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-0.5 w-7 origin-left rounded-full bg-foreground transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/bar:opacity-60 group-focus-visible/bar:opacity-60 motion-reduce:transition-none",
          active
            ? "[transform:scaleX(1)] opacity-80 group-hover/bar:opacity-90 group-focus-visible/bar:opacity-90"
            : "[transform:scaleX(0.5714)] opacity-25",
        )}
      />
    </TooltipPrimitive.Trigger>
  )
}, sameBar)

/** The peek beside a bar: the user's message, the start of the reply, and when it was sent. */
function Peek({ bar }: { bar: OutlineBar }) {
  const now = useNow(60_000)

  const { turn, seqs } = bar
  const more = seqs.length - 1

  return (
    <>
      <div className="flex items-start gap-3">
        <p className="line-clamp-2 min-w-0 flex-1 text-foreground">{turn.ask}</p>
        {turn.at === null ? null : (
          <time
            dateTime={new Date(turn.at).toISOString()}
            className="shrink-0 pt-px text-2xs text-muted-foreground tabular-nums"
          >
            {peekTime(turn.at, now)}
          </time>
        )}
      </div>
      {turn.reply ? <p className="truncate text-muted-foreground">{turn.reply}</p> : null}
      {more > 0 ? (
        <p className="text-2xs text-muted-foreground">
          and {more} more {more === 1 ? "message" : "messages"}
        </p>
      ) : null}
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
  turnTimes,
  scroller,
  atEnd,
  onJump,
}: {
  messages: readonly ChatMessage[]
  turnTimes: readonly TurnTime[]
  /** The chat's scrolling element, holding the user messages marked with `turnAnchor`. */
  scroller: RefObject<HTMLElement | null>
  /** The reader is at the chat's end, where the last turn is the one being read. */
  atEnd: boolean
  /** Called before a jump, so a pinned-to-the-end chat lets go instead of pulling back down. */
  onJump: () => void
}) {
  const [current, setCurrent] = useState<number | undefined>(undefined)

  const turns = useMemo(() => outlineTurns(messages, turnTimes), [messages, turnTimes])
  const bars = useMemo(() => condenseTurns(turns, MAX_BARS), [turns])
  // Changes only when a user message arrives or older ones load, not per streamed delta.
  const order = turns.map((turn) => turn.seq).join(",")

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

  const jump = useCallback(
    (seq: number) => {
      const element = scroller.current

      if (!element) return

      onJump()
      jumpToTurn(element, seq)
    },
    [scroller, onJump],
  )

  // A short last turn may never reach the reading line; at the end it is still the one read.
  const reading = atEnd ? turns.at(-1)?.seq : current

  if (turns.length < 2) return null

  return (
    <div className="@container pointer-events-none absolute inset-0">
      <nav
        aria-label="Conversation outline"
        className="pointer-events-auto absolute top-1/2 left-2 hidden -translate-y-1/2 flex-col @min-[52rem]:flex"
      >
        {bars.map((bar) => (
          <OutlineBarButton
            key={bar.turn.seq}
            bar={bar}
            active={!isUndefined(reading) && bar.seqs.includes(reading)}
            onJump={jump}
          />
        ))}
      </nav>
      <TooltipPrimitive.Root handle={peek}>
        {({ payload }) =>
          payload ? (
            <TooltipContent
              side="right"
              align="center"
              sideOffset={10}
              className="pointer-events-none grid w-64 max-w-none gap-1 rounded-xl p-2.5 text-left text-pretty transition-[opacity,translate] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] data-ending-style:-translate-x-1 data-ending-style:scale-100 data-starting-style:-translate-x-1 data-starting-style:scale-100 motion-reduce:transition-none"
            >
              <Peek bar={payload} />
            </TooltipContent>
          ) : null
        }
      </TooltipPrimitive.Root>
    </div>
  )
}
