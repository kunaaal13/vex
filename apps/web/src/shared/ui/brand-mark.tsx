import { cn } from "cn"
import { useId } from "react"

/** Kriya's Sidekick: theme-orange helper with a brief, reduced-motion-safe hover greeting. */
export function BrandMark({ size = 24, className }: { size?: number; className?: string }) {
  const id = useId()

  const fill = `${id}-sidekick`

  const eyes = `${id}-eyes`

  return (
    <svg
      viewBox="0 0 256 256"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("sidekick shrink-0", className)}
    >
      <defs>
        <linearGradient id={fill} gradientUnits="userSpaceOnUse" x1="38.4" y1="256" x2="192" y2="0">
          <stop stopColor="#c74614" />
          <stop offset="0.5" stopColor="#f2612d" />
          <stop offset="1" stopColor="#f58056" />
        </linearGradient>
        {/* A runtime-only mask lets the eyes blink without painting over the background. */}
        <mask id={eyes} maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
          <rect width="256" height="256" fill="white" />
          <ellipse className="sidekick-eye" cx="92" cy="114" rx="16" ry="16" fill="black" />
          <ellipse className="sidekick-eye" cx="152" cy="110" rx="16" ry="16" fill="black" />
        </mask>
      </defs>
      <g className="sidekick-body">
        <path
          fill={`url(#${fill})`}
          mask={`url(#${eyes})`}
          d="M48 98C40 66 54 34 78 30C100 26 114 44 116 62C126 36 152 24 174 34C196 44 202 68 198 94L218 78C232 68 244 86 232 102L204 134C202 156 194 172 182 184L194 204.78C202 218 184 226 172 216L152 196H106L88 216C78 228 58 218 66 204L76 184C56 170 44 150 44 128C26 132 14 118 18 102C22 90 36 90 48 98Z"
        />
      </g>
    </svg>
  )
}
