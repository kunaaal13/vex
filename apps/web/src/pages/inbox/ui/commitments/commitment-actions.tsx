import type { ChangeCommitmentInput, Commitment } from "@kriyabot/protocol/commitments"
import { Check, CircleCheck, Loader2 } from "lucide-react"

import { Button } from "@/shared/ui/button"

/** A change a button submits with the note. */
export type CommitmentAction = ChangeCommitmentInput["action"]

/** Save, resolve and cancel for an open commitment; reopen for a closed one. */
export function CommitmentActions({
  status,
  busy,
  disabled,
  onAction,
}: {
  status: Commitment["status"]
  busy: boolean
  /** No note yet, a save running, or a newer version to load first. */
  disabled: boolean
  onAction: (action: CommitmentAction) => void
}) {
  if (status !== "open") {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled} onClick={() => onAction("reopen")}>
          Reopen
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={disabled} onClick={() => onAction("update")}>
        {busy ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <Check aria-hidden="true" />
        )}
        Save update
      </Button>
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => onAction("resolve")}>
        <CircleCheck aria-hidden="true" />
        Resolve
      </Button>
      <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onAction("cancel")}>
        Cancel tracking
      </Button>
    </div>
  )
}
