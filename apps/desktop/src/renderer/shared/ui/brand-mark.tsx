import { cn } from "cn"
import { useId } from "react"

/**
 * Vex's mark: the V from the app icon, without its tile. One stroke down and one back up, in the
 * same warm orange the app has always used.
 */
export function BrandMark({ size = 24, className }: { size?: number; className?: string }) {
  const body = `${useId()}-body`

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient id={body} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6804f" />
          <stop offset="1" stopColor="#e2551f" />
        </linearGradient>
      </defs>
      <path
        d="M31 31 L50 69 L69 31"
        fill="none"
        stroke={`url(#${body})`}
        strokeWidth={14}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
