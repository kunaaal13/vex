import type { BotLook } from "@kriyabot/protocol/bot-avatars"
import { useState } from "react"

import { BotAvatar } from "./bot-avatar"
import { Button } from "./button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog"
import { FaceEditor } from "./face-editor"
import { Pencil } from "./icons"

/**
 * The bot's face, large; clicking it (or its pencil) opens the face editor. Changes apply on
 * Done; closing the dialog any other way drops them.
 */
export function FaceField({
  value,
  onChange,
}: {
  value: BotLook
  onChange: (look: BotLook) => void
}) {
  const [draft, setDraft] = useState<BotLook | null>(null)

  const done = () => {
    if (draft) onChange(draft)

    setDraft(null)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setDraft(value)}
        aria-label="Edit face"
        className="group relative grid size-24 cursor-pointer place-items-center rounded-2xl transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
      >
        <BotAvatar avatar={value} size={88} />
        <span className="absolute right-0 bottom-0 grid size-7 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-colors group-hover:text-foreground">
          <Pencil className="size-3.5" aria-hidden="true" />
        </span>
      </button>
      <Dialog
        open={draft !== null}
        onOpenChange={(open) => {
          if (!open) setDraft(null)
        }}
      >
        <DialogContent className="max-h-[92svh] gap-5 overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit face</DialogTitle>
            <DialogDescription>
              It shows in the sidebar, chats and rooms, and moves with what the bot is doing.
            </DialogDescription>
          </DialogHeader>
          {draft ? <FaceEditor value={draft} onChange={setDraft} /> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={done}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
