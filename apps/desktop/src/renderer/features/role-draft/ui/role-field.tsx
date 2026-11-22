import { roleMode } from "@vex/core/bots/role-prompts"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Loader2, Undo2 } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

const QUIET_ACTION =
  "relative inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs font-normal text-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:focus-ring disabled:pointer-events-none disabled:opacity-64 pointer-coarse:min-h-11"

/**
 * A bot's role (its instructions), with "Write with AI": the user's rough notes become proper
 * instructions, drafted on Workers AI; Undo brings the notes back. Submits as `role` with its form;
 * `botName` is the name typed so far, which the draft addresses.
 */
export function RoleField({
  id,
  botName,
  value,
  onChange,
  onBlur,
  placeholder,
  rows,
}: {
  id: string
  botName: string
  value: string
  onChange: (value: string) => void
  onBlur: () => void
  placeholder?: string
  rows?: number
}) {
  const { actions } = useHubActions()

  const write = useActionMutation({
    mutationFn: actions.draftRole,
    onSuccess: (draft, input) => {
      setBefore(input.notes)
      onChange(draft)
    },
    loadingMessage: "Writing role…",
    successMessage: "Role drafted",
    errorMessage: "Could not write role",
  })

  const [before, setBefore] = useState<string | null>(null)

  const busy = write.isPending
  const mode = roleMode(value)

  function onWrite() {
    write.mutate({ name: botName, notes: value })
  }

  function onUndo() {
    if (before === null) return

    onChange(before)
    setBefore(null)
  }

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>Role</Label>
      <Textarea
        id={id}
        name="role"
        maxLength={2000}
        rows={rows}
        readOnly={busy}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        className="min-h-28 resize-y bg-control leading-relaxed dark:bg-control"
      />
      <div className="flex items-center justify-end">
        <span className="flex shrink-0 items-center gap-4">
          {before === null ? null : (
            <button type="button" className={QUIET_ACTION} disabled={busy} onClick={onUndo}>
              <Undo2 className="size-3" aria-hidden="true" />
              Undo
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={onWrite}
            className={QUIET_ACTION}
            aria-busy={busy}
            title={
              mode === "write"
                ? "Write clear instructions for the bot from your notes"
                : "Reformat what you wrote into clear instructions, keeping all of it"
            }
          >
            {busy ? (
              <Loader2
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : null}
            {busy ? "Drafting…" : mode === "write" ? "Draft with AI" : "Improve with AI"}
          </button>
        </span>
      </div>
    </div>
  )
}
