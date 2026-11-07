import type { BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { cn } from "cn"
import { UsersRound } from "lucide-react"

import { BotAvatar } from "./bot-avatar"

/** Where each face sits in the square, back to front, by how many faces show. */
const LAYOUT: Record<2 | 3, { left: number; top: number }[]> = {
  2: [
    { left: 0, top: 0 },
    { left: 0.3, top: 0.3 },
  ],
  3: [
    { left: 0.22, top: 0 },
    { left: 0, top: 0.42 },
    { left: 0.44, top: 0.42 },
  ],
}

/** Face size as a share of the square, by how many faces show. */
const FACE: Record<2 | 3, number> = { 2: 0.7, 3: 0.56 }

const FRONT_SHADOW = "drop-shadow(-1.5px -1.5px 1.5px rgb(0 0 0 / 0.45))"

/**
 * A room's face: its bots' faces overlapping in one square, Slack-style, each one in front lifted
 * by a soft shadow. One bot shows alone; four or more show three with a "+N".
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
  const shown = avatars.slice(0, 3)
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

  const count = shown.length === 2 ? 2 : 3
  const face = Math.round(size * FACE[count])
  const ring = Math.max(1.5, size / 16)

  return (
    <span className={box} style={{ width: size, height: size }} aria-hidden="true">
      {shown.map((avatar, index) => {
        const spot = LAYOUT[count][index] ?? { left: 0, top: 0 }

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
          className="absolute -right-1 -bottom-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-secondary px-0.5 text-[0.55rem] font-semibold text-foreground tabular-nums"
          style={{ boxShadow: `0 0 0 ${ring}px rgb(0 0 0 / 0.35)` }}
        >
          +{extra}
        </span>
      ) : null}
    </span>
  )
}
