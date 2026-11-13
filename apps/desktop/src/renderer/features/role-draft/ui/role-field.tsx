import { roleMode } from "@kriyabot/engines/role-prompts"
import { Loader2, Sparkles, Undo2 } from "lucide-react"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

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
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>Role</Label>
        <span className="flex items-center gap-1">
          {before === null ? null : (
            <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onUndo}>
              <Undo2 aria-hidden="true" />
              Undo
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={onWrite}
            title={
              mode === "write"
                ? "Write clear instructions for the bot from your notes"
                : "Reformat what you wrote into clear instructions, keeping all of it"
            }
          >
            {busy ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            {mode === "write" ? "Write with AI" : "Reformat with AI"}
          </Button>
        </span>
      </div>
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
      />
      <p className="text-xs text-muted-foreground">
        Empty or a few words: AI writes the instructions. Longer text: AI reformats it, keeping
        everything.
      </p>
    </div>
  )
}
