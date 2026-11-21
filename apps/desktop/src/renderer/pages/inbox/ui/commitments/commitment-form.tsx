import { useSelector } from "@tanstack/react-form"
import { ChangeCommitmentInput, type Commitment } from "@vex/core/commitments/schema"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { useAlert } from "@/shared/ui/alert"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"

import { type CommitmentAction, CommitmentActions } from "./commitment-actions"

/** What a submit sends besides the fields; buttons other than Save pass their own action. */
interface SubmitMeta {
  action: CommitmentAction
}

const UPDATE: SubmitMeta = { action: "update" }

/** What each change records: what the toast says once it lands. */
const DONE: Record<CommitmentAction, string> = {
  update: "Update saved",
  resolve: "Commitment resolved",
  cancel: "Commitment cancelled",
  reopen: "Commitment reopened",
}

/**
 * A new note (and optional evidence) for one revision of a commitment. Every action records the
 * note: as the update, or as the reason for resolving, cancelling or reopening. The fields start
 * empty, so an unedited save never repeats the previous note.
 */
export function CommitmentForm({
  item,
  stale,
  onChange,
  onSaved,
}: {
  item: Commitment
  /** A newer revision exists; saving waits until the user loads it. */
  stale: boolean
  onChange: (input: ChangeCommitmentInput) => Promise<Commitment>
  onSaved: (item: Commitment) => void
}) {
  const alert = useAlert()

  const change = useActionMutation({
    mutationFn: onChange,
    onSuccess: onSaved,
    successMessage: (_saved, { action }) => DONE[action],
    errorMessage: "Could not update commitment",
  })

  const form = useAppForm({
    defaultValues: { note: "", evidence: "", waitingOn: item.waitingOn },
    onSubmitMeta: UPDATE,
    onSubmit: async ({ value, meta }) => {
      if (stale) return

      await change.mutateAsync({
        id: item.id,
        revision: item.revision,
        action: meta.action,
        ...value,
      })
    },
  })

  const dirty = useSelector(form.store, (state) => !state.isDefaultValue)
  const note = useSelector(form.store, (state) => state.values.note)

  const busy = change.isPending

  useUnsavedChanges(dirty)

  async function onAction(action: CommitmentAction) {
    if (action === "cancel") {
      const confirmed = await alert.confirm({
        title: "Cancel this commitment?",
        description:
          "Your note is saved as the reason. It stops being open; its history stays, and you can reopen it.",
        confirmLabel: "Cancel commitment",
        cancelLabel: "Keep commitment",
      })

      if (!confirmed) return
    }

    void form.handleSubmit({ action }).catch(() => undefined)
  }

  return (
    <>
      <form.AppField name="note" validators={{ onBlur: ChangeCommitmentInput.shape.note }}>
        {(field) => (
          <field.Textarea
            label={item.status === "open" ? "Note" : "Why reopen it?"}
            maxLength={2000}
            rows={3}
            readOnly={busy}
            placeholder="What changed? Saved with whichever action you pick below."
          />
        )}
      </form.AppField>
      <form.AppField
        name="evidence"
        validators={{ onBlur: ChangeCommitmentInput.shape.evidence.removeDefault() }}
      >
        {(field) => (
          <field.Textarea
            label="New evidence or source (optional)"
            maxLength={2000}
            rows={2}
            readOnly={busy}
            placeholder="What confirms the outcome? Include a source or reference."
          />
        )}
      </form.AppField>
      {item.status === "open" ? (
        <form.Field name="waitingOn">
          {(field) => (
            <SegmentedControl
              aria-label="Waiting on"
              disabled={busy}
              value={field.state.value}
              onValueChange={(value) => {
                if (value === "bot" || value === "user" || value === "external")
                  field.handleChange(value)
              }}
            >
              <SegmentedControlItem value="bot">Bot</SegmentedControlItem>
              <SegmentedControlItem value="user">You</SegmentedControlItem>
              <SegmentedControlItem value="external">Someone else</SegmentedControlItem>
            </SegmentedControl>
          )}
        </form.Field>
      ) : null}
      <CommitmentActions
        status={item.status}
        proposed={item.resolveProposed}
        busy={busy}
        disabled={busy || stale || !note.trim()}
        onAction={(action) => void onAction(action)}
      />
    </>
  )
}
