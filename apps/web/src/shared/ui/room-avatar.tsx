import type { BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { cn } from "cn"
import { UsersRound } from "lucide-react"

import { BotAvatar } from "./bot-avatar"

/** Where the two faces sit in the square, back to front. */
const LAYOUT = [
  { left: 0, top: 0 },
  { left: 0.3, top: 0.3 },
]

/** Face size as a share of the square. */
const FACE = 0.7

const FRONT_SHADOW = "drop-shadow(-1.5px -1.5px 1.5px rgb(0 0 0 / 0.45))"

/**
 * A room's face: its bots' faces overlapping in one square, Slack-style, each one in front lifted
 * by a soft shadow. One bot shows alone; three or more show two with a "+N" for the rest.
 */
export function RoomAvatar({
  avatars,
  size = 32,
  className,
}: {
  avatars: readonly BotAvatarKind[]
  size?: number
  className?: string
}) {
  const shown = avatars.slice(0, 2)
  const extra = avatars.length - shown.length
  const box = cn("relative shrink-0", className)
  const only = shown.length === 1 ? shown[0] : undefined

  if (shown.length === 0) {
    return (
      <span
        className={cn(box, "grid place-items-center rounded-full bg-foreground/6")}
        style={{ width: size, height: size }}
      >
        <UsersRound className="size-1/2 text-muted-foreground" aria-hidden="true" />
      </span>
    )
  }

  if (only) {
    return (
      <span className={cn(box, "grid place-items-center")} style={{ width: size, height: size }}>
        <BotAvatar avatar={only} size={size} />
      </span>
    )
  }

  const face = Math.round(size * FACE)
  const ring = Math.max(1.5, size / 16)
  const badge = Math.max(14, Math.round(size * 0.44))

  return (
    <span className={box} style={{ width: size, height: size }} aria-hidden="true">
      {shown.map((avatar, index) => {
        const spot = LAYOUT[index] ?? { left: 0, top: 0 }

        return (
          <span
            key={`${avatar}-${spot.left}-${spot.top}`}
            className="absolute grid place-items-center rounded-full"
            style={{
              left: spot.left * size,
              top: spot.top * size,
              // A shadow, not a ring, so the face in front reads as in front on any row colour.
              filter: index > 0 ? FRONT_SHADOW : undefined,
            }}
          >
            <BotAvatar avatar={avatar} size={face} />
          </span>
        )
      })}
      {extra > 0 ? (
        <span
          className="absolute -right-1 -bottom-1 grid place-items-center rounded-full bg-secondary px-1 leading-none font-semibold text-foreground tabular-nums"
          style={{
            height: badge,
            minWidth: badge,
            fontSize: Math.max(9, Math.round(badge * 0.5)),
            boxShadow: `0 0 0 ${ring}px rgb(0 0 0 / 0.35)`,
          }}
        >
          +{extra}
        </span>
      ) : null}
    </span>
  )
}
