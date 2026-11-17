import { MAX_DENY_REASON_LENGTH } from "@vex/core/protocol/event-log"
import { type FormEvent, type KeyboardEvent, useState } from "react"

import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"

/** Focuses the note field once it mounts; a stable callback ref, so typing never refocuses it. */
const focusOnMount = (node: HTMLInputElement | null) => node?.focus()

/**
 * The inline field "Deny with note…" opens on an approval card: the user's words go to the bot
 * with the denial. Left empty, Deny still denies, without a reason. Escape goes back to the choices.
 */
export function DenyNoteForm({
  onDeny,
  onCancel,
}: {
  onDeny: (reason: string) => void
  onCancel: () => void
}) {
  const [reason, setReason] = useState("")

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onDeny(reason)
  }

  const cancelOnEscape = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return

    event.preventDefault()
    onCancel()
  }

  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={submit}>
      <Input
        ref={focusOnMount}
        aria-label="Why you are denying this"
        placeholder="Tell the bot why, or what to do instead"
        maxLength={MAX_DENY_REASON_LENGTH}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        onKeyDown={cancelOnEscape}
        className="min-w-48 flex-1"
      />
      <Button type="submit" size="sm" variant="outline">
        Deny
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  )
}

/** A settled card's outcome: "Denied: <reason>" when the user gave one, else just the state. */
export function DeniedReason({ reason }: { reason: string }) {
  return (
    <p className="text-sm break-words">
      <span className="font-medium">Denied:</span> {reason}
    </p>
  )
}
