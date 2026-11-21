import { roleMode } from "@vex/core/bots/role-prompts"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import { Loader2, Undo2 } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

/**
 * A bot's role (its instructions), with "Write with AI": the user's rough notes become proper
 * instructions, drafted on Workers AI; Undo brings the notes back. Submits as `role` with its form;
 * `botName` is the name typed so far, which the draft addresses. `rows` is the field's least height;
 * `required` marks the label and tells assistive technology.
 */
export function RoleField({
  id,
  botName,
  value,
  onChange,
  onBlur,
  placeholder,
  rows = 6,
  required = false,
}: {
  id: string
  botName: string
  value: string
  onChange: (value: string) => void
  onBlur: () => void
  placeholder?: string
  rows?: number
  required?: boolean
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
      <Label htmlFor={id}>
        Role
        {required ? <span className="font-normal text-muted-foreground">Required</span> : null}
      </Label>
      <div className="overflow-hidden rounded-xl border border-input bg-control transition-colors has-[textarea:focus-visible]:focus-ring-field">
        <Textarea
          id={id}
          name="role"
          maxLength={2000}
          rows={rows}
          required={required}
          aria-required={required}
          readOnly={busy}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          // `rows` is the floor; a longer role grows the field up to a cap, then scrolls.
          style={{ minHeight: `calc(${rows}lh + 1.5rem)` }}
          className="max-h-96 min-h-0 rounded-none border-0 bg-transparent px-3.5 py-3 leading-relaxed focus-visible:border-0 focus-visible:outline-none!"
        />
        <div className="flex items-center justify-end border-t border-border p-1.5">
          <span className="flex shrink-0 items-center gap-0.5">
            {before === null ? null : (
              <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onUndo}>
                <Undo2 aria-hidden="true" />
                Undo
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="xs"
              disabled={busy}
              onClick={onWrite}
              className="font-medium text-foreground"
              title={
                mode === "write"
                  ? "Write clear instructions for the bot from your notes"
                  : "Reformat what you wrote into clear instructions, keeping all of it"
              }
            >
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              {busy ? "Drafting…" : mode === "write" ? "Draft with AI" : "Improve with AI"}
            </Button>
          </span>
        </div>
      </div>
    </div>
  )
}
