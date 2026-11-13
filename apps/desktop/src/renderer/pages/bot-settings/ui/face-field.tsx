import type { BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { Pencil } from "lucide-react"
import { useState } from "react"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { FacePicker } from "@/shared/ui/face-picker"

/** The bot's face, large; clicking it (or its pencil) opens the picker, and a pick closes it. */
export function FaceField({
  value,
  onChange,
}: {
  value: BotAvatarKind
  onChange: (kind: BotAvatarKind) => void
}) {
  const [open, setOpen] = useState(false)

  return (
    <div className="flex flex-col items-center gap-2">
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
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Pick a face</DialogTitle>
            <DialogDescription>It shows in the sidebar, chats and rooms.</DialogDescription>
          </DialogHeader>
          <FacePicker
            value={value}
            onChange={(kind) => {
              onChange(kind)
              setOpen(false)
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
