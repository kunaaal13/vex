import { BOT_AVATAR_KINDS, type BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { cn } from "cn"

import { BotAvatar } from "./bot-avatar"

/**
 * A grid of bot faces; the chosen one is pressed. `faceSize` and `gridClassName` make it a
 * tighter strip where room is short.
 */
export function FacePicker({
  value,
  onChange,
  faceSize = 36,
  gridClassName,
}: {
  value: BotAvatarKind
  onChange: (kind: BotAvatarKind) => void
  faceSize?: number
  gridClassName?: string
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Face</legend>
      <div className={cn("grid grid-cols-6 gap-2", gridClassName)}>
        {BOT_AVATAR_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            aria-label={kind.replace("-", " ")}
            aria-pressed={kind === value}
            onClick={() => onChange(kind)}
            className="grid place-items-center rounded-lg border p-1.5 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:border-primary aria-pressed:bg-accent"
          >
            <BotAvatar avatar={kind} size={faceSize} />
          </button>
        ))}
      </div>
    </fieldset>
  )
}
