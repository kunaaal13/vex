import { BOT_AVATAR_LOOKS, type BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { RobotHead, type RobotHeadState } from "robot-heads"

/** What a bot is doing, as its face shows it. */
export type BotActivity = "idle" | "thinking" | "speaking" | "error"

const STATE_FOR_ACTIVITY: Record<BotActivity, RobotHeadState> = {
  idle: "idle",
  thinking: "thinking",
  speaking: "speaking",
  error: "error",
}

function seedOf(value: string): number {
  let hash = 0

  for (const char of value) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0

  return (Math.abs(hash) % 1000) / 1000
}

/** A bot's face. Decorative: its name always sits in text beside it. */
export function BotAvatar({
  avatar,
  activity = "idle",
  size = 40,
  className,
}: {
  avatar: BotAvatarKind
  activity?: BotActivity
  size?: number
  className?: string
}) {
  const look = BOT_AVATAR_LOOKS[avatar]

  return (
    <RobotHead
      shape={look.shape}
      color={look.color}
      state={STATE_FOR_ACTIVITY[activity]}
      size={size}
      seed={seedOf(avatar)}
      antenna={false}
      floorShadow={size >= 56}
      aria-hidden="true"
      {...(className ? { className } : {})}
      style={{ flexShrink: 0 }}
    />
  )
}
