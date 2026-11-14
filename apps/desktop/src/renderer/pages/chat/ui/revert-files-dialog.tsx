import type { ChatMessage } from "@kriyabot/chat/messages"

import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"

/** A branch or an edit that drops turns which changed the bot's files. */
export type Rewind = { kind: "edit"; message: ChatMessage } | { kind: "branch"; turnId: number }

/** The first turn a rewind drops: an edit drops its own turn, a branch the ones after it. */
export function droppedFrom(rewind: Rewind): number {
  return rewind.kind === "edit" ? rewind.message.turnId : rewind.turnId + 1
}

interface RevertFilesDialogProps {
  /** The rewind waiting on the answer; null keeps the dialog closed. */
  rewind: Rewind | null
  onKeep: (rewind: Rewind) => void
  onRevert: (rewind: Rewind) => void
  onCancel: () => void
}

/**
 * Asks, before a branch or an edit drops turns that changed files, whether the bot's folder goes
 * back too. Closing it cancels the branch or the edit.
 */
export function RevertFilesDialog({ rewind, onKeep, onRevert, onCancel }: RevertFilesDialogProps) {
  const when = rewind?.kind === "edit" ? "before this message" : "after this reply"

  function keep() {
    if (rewind) onKeep(rewind)
  }

  function revert() {
    if (rewind) onRevert(rewind)
  }

  return (
    <Dialog open={rewind !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Revert files too?</DialogTitle>
          <DialogDescription>
            Later turns changed files in this chat's folder. Put them back as they were {when}, or
            keep them as they are. You can undo a revert.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={keep}>
            Keep files
          </Button>
          <Button onClick={revert}>Revert files</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
