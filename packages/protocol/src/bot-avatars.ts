import { isString } from "@kriyabot/shared/guards"
import { z } from "zod"

/** Every look a bot can wear: a head (rectangle, square, circle or hexagon) and a colour. Data, so the hub and the UI agree. */
export const BOT_AVATAR_LOOKS = {
  "blue-rectangle": { head: "rectangle", color: "#2b49a3" },
  "coral-circle": { head: "circle", color: "#e0563f" },
  "green-hexagon": { head: "hexagon", color: "#2f8f5b" },
  "violet-square": { head: "square", color: "#6b46c1" },
  "amber-rectangle": { head: "rectangle", color: "#d98a1c" },
  "teal-circle": { head: "circle", color: "#1f8a99" },
  "pink-hexagon": { head: "hexagon", color: "#d6457f" },
  "graphite-square": { head: "square", color: "#3d4452" },
  "red-rectangle": { head: "rectangle", color: "#b8323a" },
  "indigo-circle": { head: "circle", color: "#3f3fb0" },
  "lime-hexagon": { head: "hexagon", color: "#6e9a1f" },
  "sky-square": { head: "square", color: "#2f86d6" },
} as const satisfies Record<
  string,
  { head: "rectangle" | "square" | "circle" | "hexagon"; color: string }
>

export type BotAvatarKind = keyof typeof BOT_AVATAR_LOOKS

const isKind = (value: unknown): value is BotAvatarKind =>
  isString(value) && Object.hasOwn(BOT_AVATAR_LOOKS, value)

export const BOT_AVATAR_KINDS: readonly BotAvatarKind[] =
  Object.keys(BOT_AVATAR_LOOKS).filter(isKind)

export const BotAvatarKind = z.custom<BotAvatarKind>(isKind, "Unknown avatar")

/** The first look no bot wears yet; once all are taken, cycle through them. */
export function pickAvatar(taken: readonly string[]): BotAvatarKind {
  const used = new Set(taken)

  return (
    BOT_AVATAR_KINDS.find((kind) => !used.has(kind)) ??
    BOT_AVATAR_KINDS[taken.length % BOT_AVATAR_KINDS.length] ??
    "blue-rectangle"
  )
}
