// What a bot shows while it works: a 3×3 grid of dots with a soft wave rolling across it
// diagonally, a shimmering word that changes now and then, and (when the start is known) a timer.

import { formatDuration } from "@vex/core/chat/turn-times"
import { cn } from "cn"
import { useEffect, useRef, useState } from "react"

import { useInterval } from "@/shared/hooks/use-interval"
import { useNow } from "@/shared/hooks/use-now"

/** One wave across the grid. */
const WAVE_MS = 1200

/** Each dot's delay: its diagonal (row plus column), so the wave rolls from the top left corner. */
const CELLS = Array.from({ length: 9 }, (_, index) => {
  const row = Math.floor(index / 3)
  const column = index % 3

  return { id: `${row}-${column}`, delay: (row + column) * 110 }
})

/** Words in place of "Working", one picked at random and changed every `WORD_MS`. */
const WORDS = [
  "Churning",
  "Pondering",
  "Tinkering",
  "Brewing",
  "Mulling",
  "Noodling",
  "Conjuring",
  "Wrangling",
  "Crunching",
  "Percolating",
  "Untangling",
  "Cooking",
  "Scheming",
  "Whirring",
  "Simmering",
  "Sleuthing",
  "Puzzling",
  "Weaving",
] as const

const WORD_MS = 6000

/** A random word other than `current`. */
function nextWord(current: string | null): string {
  const choices = WORDS.filter((word) => word !== current)

  return choices[Math.floor(Math.random() * choices.length)] ?? WORDS[0]
}

/** The 3×3 grid on its own, sized to sit beside a line of small text. */
export function PixelLoader({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 grid-cols-[repeat(3,3px)] gap-[2.5px]", className)}
    >
      {CELLS.map(({ id, delay }) => (
        <span
          key={id}
          className="size-[3px] animate-pixel-on rounded-full bg-foreground opacity-20 motion-reduce:animate-none"
          style={{ animationDuration: `${WAVE_MS}ms`, animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  )
}

/** The working word, changing every few seconds, with a light sweeping across it. */
function ShimmerWord() {
  const [word, setWord] = useState(() => nextWord(null))

  useInterval(() => setWord(nextWord), WORD_MS)

  return (
    <span
      key={word}
      className="bg-[linear-gradient(90deg,var(--muted-foreground)_35%,var(--foreground)_50%,var(--muted-foreground)_65%)] bg-size-[200%_100%] bg-clip-text text-sm text-transparent motion-safe:[animation:var(--animate-label-enter),var(--animate-shimmer-text)]"
    >
      {word}
    </span>
  )
}

function Elapsed({ since }: { since: number }) {
  const now = useNow(1000)

  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {formatDuration(now - since)}
    </span>
  )
}

/** The loader, a working word and, given `since` (epoch ms), how long it has run. */
export function WorkingStatus({
  since,
  announce = true,
  className = "",
}: {
  since?: number | undefined
  /** Off where another region already says the bot is working, as the chat page's reply line does. */
  announce?: boolean | undefined
  className?: string
}) {
  return (
    <div className={cn("flex h-6 w-fit items-center gap-2.5", className)}>
      <PixelLoader />
      <ShimmerWord />
      {announce ? <WorkingAnnouncement /> : null}
      {since === undefined ? null : <Elapsed since={since} />}
    </div>
  )
}

/**
 * The one announcement a working bot makes. The word and the timer beside it change every few
 * seconds, so they stay out of the live region: read on request, never announced per tick.
 */
export function WorkingAnnouncement() {
  const spoken = useRef<HTMLOutputElement>(null)

  // A live region's first content is not announced, so the text lands in a commit after the region
  // is in the page. Both commits fall in the same frame, leaving it unproven whether a screen
  // reader saw the empty region first; only a region that outlives the turn would settle that.
  useEffect(() => {
    if (spoken.current) spoken.current.textContent = "Working"
  }, [])

  return <output ref={spoken} className="sr-only" />
}
