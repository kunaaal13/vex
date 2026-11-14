import { cn } from "cn"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

const RADIUS = 6
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

const COMPACT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })

/** A token count as "850", "12.5k" or "1m". */
export const formatTokens = (count: number) => COMPACT.format(count).toLowerCase()

/**
 * How full the model's context window is: a small ring, amber from 75%, red from 90%. The window
 * size is the engine's own report (CLIs) or else `windowSize` (models.dev); without either, none.
 */
export function ContextRing({
  context,
  windowSize,
}: {
  context: { used: number; size: number | null } | null
  /** The model's context window from models.dev, for engines that do not report one. */
  windowSize: number | null
}) {
  const total = context?.size ?? windowSize

  if (!context || !total) return null

  const share = Math.min(1, context.used / total)
  const percent = Math.round(share * 100)
  const used = formatTokens(context.used)
  const size = formatTokens(total)

  const label = `Context ${percent}% full (${used} of ${size} tokens)`

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(
              "flex h-8 shrink-0 cursor-default items-center gap-1.5 rounded-full px-2 text-muted-foreground transition-colors outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring",
              share >= 0.75 && "text-warning",
              share >= 0.9 && "text-destructive",
            )}
          />
        }
      >
        <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden="true">
          <circle
            cx="8"
            cy="8"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.25"
            strokeWidth="2"
          />
          <circle
            cx="8"
            cy="8"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - share)}
          />
        </svg>
        <span aria-hidden="true" className="text-2xs tabular-nums">
          {percent}%
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="grid gap-1 py-2">
        <span className="font-medium">Context {percent}% full</span>
        <span className="text-muted-foreground tabular-nums">
          {used} of {size} tokens
        </span>
        {share >= 0.75 ? (
          <span className="text-muted-foreground">Nearly full: start a new chat with ⌘J.</span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  )
}
