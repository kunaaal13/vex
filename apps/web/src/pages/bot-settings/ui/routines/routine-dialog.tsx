import type { SaveRoutineInput } from "@kriyabot/protocol/routines"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"

import { type Editing, initialDraft } from "../../model/routine-draft"
import { RoutineForm } from "./routine-form"

const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The routine editor: a new routine from a preset, or an existing one. Remount it per routine. */
export function RoutineDialog({
  editing,
  onClose,
  onSave,
}: {
  editing: Editing
  onClose: () => void
  onSave: (input: SaveRoutineInput) => Promise<void>
}) {
  const current = editing?.kind === "edit" ? editing.routine : null

  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="gap-0 p-0 sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>{current ? `Edit ${current.name}` : "New routine"}</DialogTitle>
          <DialogDescription>
            The bot runs the prompt on schedule in this routine's own chat.
          </DialogDescription>
        </DialogHeader>
        {editing ? (
          <RoutineForm
            routineId={current?.id ?? null}
            initial={initialDraft(editing, browserTimezone())}
            onSave={onSave}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
