import type { Bot } from "@kriyabot/protocol/hub-socket"
import { cn } from "cn"

import { BotAvatar } from "@/shared/ui/bot-avatar"

/**
 * A project's team as a small row of overlapping faces, the first `max` of them; a sidebar row's
 * quiet hint of who works there. Decorative: `label` names them for assistive tech.
 */
export function TeamFaces({
  bots,
  max = 3,
  size = 16,
  className,
}: {
  bots: readonly Bot[]
  max?: number
  size?: number
  className?: string
}) {
  const shown = bots.slice(0, max)

  if (shown.length === 0) return null

  return (
    <span
      title={bots.map((bot) => bot.name).join(", ")}
      className={cn("flex shrink-0 items-center -space-x-1.5", className)}
    >
      {shown.map((bot) => (
        <BotAvatar key={bot.id} avatar={bot.avatar} size={size} className="shrink-0" />
      ))}
    </span>
  )
}
