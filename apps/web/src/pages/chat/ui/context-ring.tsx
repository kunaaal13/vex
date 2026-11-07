import { cn } from "cn"

const RADIUS = 6
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** How full the CLI's context window is: a small ring, amber from 75%, red from 90%. */
export function ContextRing({ context }: { context: { used: number; size: number } | null }) {
  if (!context) return null

  const share = Math.min(1, context.used / context.size)
  const percent = Math.round(share * 100)
  const label = `Context ${percent}% full (${Math.round(context.used / 1000)}k of ${Math.round(context.size / 1000)}k tokens)`

  return (
    <span
      title={label}
      className={cn(
        "grid size-9 shrink-0 place-items-center text-muted-foreground",
        share >= 0.75 && "text-amber-500",
        share >= 0.9 && "text-destructive",
      )}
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
      <span className="sr-only">{label}</span>
    </span>
  )
}
