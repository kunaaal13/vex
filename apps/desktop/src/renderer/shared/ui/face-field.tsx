import { BOT_AVATAR_KINDS, type BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { useState } from "react"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Pencil } from "@/shared/ui/icons"

/** The bot's face, large; clicking it (or its pencil) opens the face picker, and a pick closes it. */
export function FaceField({
  value,
  onChange,
}: {
  value: BotAvatarKind
  onChange: (kind: BotAvatarKind) => void
}) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Change face"
        className="group relative grid size-24 cursor-pointer place-items-center rounded-2xl transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
      >
        <BotAvatar avatar={value} size={88} />
        <span className="absolute right-0 bottom-0 grid size-7 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-colors group-hover:text-foreground">
          <Pencil className="size-3.5" aria-hidden="true" />
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-6 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Pick a face</DialogTitle>
            <DialogDescription>It shows in the sidebar, chats and rooms.</DialogDescription>
          </DialogHeader>
          <fieldset className="grid grid-cols-4 gap-3">
            <legend className="sr-only">Face</legend>
            {BOT_AVATAR_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={kind === value}
                aria-label={kind.replace("-", " ")}
                onClick={() => {
                  onChange(kind)
                  setOpen(false)
                }}
                className="grid aspect-square cursor-pointer place-items-center rounded-2xl transition-[background-color,box-shadow] outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-secondary aria-pressed:ring-1 aria-pressed:ring-foreground/20"
              >
                <BotAvatar avatar={kind} size={64} />
              </button>
            ))}
          </fieldset>
        </DialogContent>
      </Dialog>
    </>
  )
}
