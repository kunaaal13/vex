import { cn } from "cn"
import { useId } from "react"

/**
 * Kriyabot's mark: a lowercase "k" on a brand-orange tile, its upper arm throwing a small spark
 * ("kriya" is action). Pure SVG, so it stays crisp at any size and paints in any tab.
 */
export function BrandMark({ size = 24, className }: { size?: number; className?: string }) {
  const id = useId()
  const fill = `${id}-fill`
  const shine = `${id}-shine`

  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff7d3f" />
          <stop offset="1" stopColor="#dd4a10" />
        </linearGradient>
        <linearGradient id={shine} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="6.5" fill={`url(#${fill})`} />
      <rect width="24" height="24" rx="6.5" fill={`url(#${shine})`} />
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="23"
        rx="6"
        fill="none"
        stroke="#000"
        strokeOpacity="0.12"
      />
      <g stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M8 5.6v12.8" />
        <path d="M8 13.2l5.6-5.1" />
        <path d="M10.7 11.3l4.8 7.1" />
      </g>
      <path d="M17.4 3.7l.55 1.6 1.6.55-1.6.55-.55 1.6-.55-1.6-1.6-.55 1.6-.55z" fill="#fff" />
    </svg>
  )
}
