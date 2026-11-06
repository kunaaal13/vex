import { BOT_AVATAR_KINDS, type BotAvatarKind } from "@kriyabot/protocol/bot-avatars"

import { BotAvatar } from "./bot-avatar"

/** A grid of bot faces; the chosen one is pressed. */
export function FacePicker({
  value,
  onChange,
}: {
  value: BotAvatarKind
  onChange: (kind: BotAvatarKind) => void
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Face</legend>
      <div className="grid grid-cols-6 gap-2">
        {BOT_AVATAR_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            aria-label={kind.replace("-", " ")}
            aria-pressed={kind === value}
            onClick={() => onChange(kind)}
            className="grid place-items-center rounded-lg border p-1.5 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:border-primary aria-pressed:bg-accent"
          >
            <BotAvatar avatar={kind} size={36} />
          </button>
        ))}
      </div>
    </fieldset>
  )
}
