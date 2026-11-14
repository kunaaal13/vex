import { cn } from "cn"
import { useId } from "react"

/** The LED pixels of the happy face: `^ ^` eyes and a smile, on the bot's screen. */
const FACE = [
  [38.6, 39.5, 3.8],
  [34, 44.1, 3.8],
  [43.2, 44.1, 3.8],
  [57.6, 39.5, 3.8],
  [53, 44.1, 3.8],
  [62.2, 44.1, 3.8],
  [39.6, 53, 3.6],
  [56.8, 53, 3.6],
  [43.9, 57.3, 3.6],
  [48.2, 57.3, 3.6],
  [52.5, 57.3, 3.6],
] as const

/** Kriya's mark: the happy orange bot from the app icon, without its tile. */
export function BrandMark({ size = 24, className }: { size?: number; className?: string }) {
  const body = `${useId()}-body`

  return (
    <svg
      viewBox="12 11 76 76"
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
      <rect x="14.5" y="41" width="9" height="16" rx="3.5" fill="#b8461a" />
      <rect x="76.5" y="41" width="9" height="16" rx="3.5" fill="#b8461a" />
      <rect x="21" y="21" width="58" height="56" rx="15" fill={`url(#${body})`} />
      <rect x="28.5" y="28.5" width="43" height="41" rx="9" fill="#0e1013" />
      {FACE.map(([x, y, cell]) => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width={cell}
          height={cell}
          rx={cell * 0.2}
          fill="#fff1e8"
        />
      ))}
    </svg>
  )
}
