// What a bot shows while it works: a 3×3 pixel grid with a chevron wave driving right, a
// shimmering word that changes now and then, and (when the start is known) a live timer.

import { formatDuration } from "@kriyabot/chat/turn-times"
import { cn } from "cn"
import { useState } from "react"

import { useInterval } from "@/shared/hooks/use-interval"
import { useNow } from "@/shared/hooks/use-now"

/** One wave lasts this long; shorter than the sweep across, so two fronts are always moving. */
const WAVE_MS = 650

/** Each cell's delay: its column plus its distance from the middle row, a chevron pointing right. */
const CELLS = Array.from({ length: 9 }, (_, index) => {
  const row = Math.floor(index / 3)
  const column = index % 3

  return { id: `${row}-${column}`, delay: (column + Math.abs(row - 1)) * 90 }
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
      className={cn("grid shrink-0 grid-cols-[repeat(3,4px)] gap-[1.5px]", className)}
    >
      {CELLS.map(({ id, delay }) => (
        <span
          key={id}
          className="size-1 animate-pixel-on rounded-[1px] bg-foreground opacity-15 motion-reduce:animate-none"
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
      className="bg-[linear-gradient(90deg,var(--muted-foreground)_35%,var(--foreground)_50%,var(--muted-foreground)_65%)] bg-size-[200%_100%] bg-clip-text text-xs font-medium text-transparent motion-safe:[animation:var(--animate-label-enter),var(--animate-shimmer-text)]"
    >
      {word}
    </span>
  )
}

function Elapsed({ since }: { since: number }) {
  const now = useNow(1000)

  return (
    <span className="font-mono text-2xs text-muted-foreground tabular-nums">
      {formatDuration(now - since)}
    </span>
  )
}

/** The loader, a working word and, given `since` (epoch ms), how long it has run. */
export function WorkingStatus({
  since,
  className = "",
}: {
  since?: number | undefined
  className?: string
}) {
  return (
    <output className={cn("flex w-fit items-center gap-2.5", className)} aria-live="polite">
      <PixelLoader />
      <ShimmerWord />
      {since === undefined ? null : <Elapsed since={since} />}
    </output>
  )
}
