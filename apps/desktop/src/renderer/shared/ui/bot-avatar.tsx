import type { BotLook } from "@kriyabot/protocol/bot-avatars"
import { RobotHead, type RobotHeadState } from "robot-heads"

/** What a bot is doing, as its face shows it: one of robot-heads' states. */
export type BotActivity = RobotHeadState

function seedOf(look: BotLook): number {
  let hash = 0

  for (const char of `${look.shape}${look.color}${look.trim}${look.screen}`) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0
  }

  return (Math.abs(hash) % 1000) / 1000
}

/** A bot's face. Decorative: its name always sits in text beside it. */
export function BotAvatar({
  avatar,
  activity = "idle",
  size = 40,
  className,
}: {
  avatar: BotLook
  activity?: BotActivity
  size?: number
  className?: string
}) {
  return (
    <RobotHead
      shape={avatar.shape}
      color={avatar.color}
      trimColor={avatar.trim}
      screenColor={avatar.screen}
      state={activity}
      size={size}
      seed={seedOf(avatar)}
      antenna={avatar.antenna}
      floorShadow={size >= 56}
      aria-hidden="true"
      {...(className ? { className } : {})}
      style={{ flexShrink: 0 }}
    />
  )
}
