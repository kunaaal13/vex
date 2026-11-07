import { roleMode } from "@kriyabot/engines/role-prompts"
import { errorMessage } from "@kriyabot/shared/errors"
import { Loader2, Sparkles, Undo2 } from "lucide-react"
import { useRef, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"

import { Button } from "./button"
import { Label } from "./label"
import { Textarea } from "./textarea"

/**
 * A bot's role (its instructions), with "Write with AI": the user's rough notes become proper
 * instructions, drafted on Workers AI; Undo brings the notes back. Submits as `role` with its form,
 * and reads the bot's name from the form's `name` field.
 */
export function RoleField({
  id,
  defaultValue = "",
  placeholder,
  rows,
}: {
  id: string
  defaultValue?: string
  placeholder?: string
  rows?: number
}) {
  const { actions } = useHub()
  const field = useRef<HTMLTextAreaElement>(null)
  const [value, setValue] = useState(defaultValue)
  const [before, setBefore] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mode = roleMode(value)

  async function onWrite() {
    const form = field.current?.form

    setBusy(true)
    setError(null)

    try {
      const draft = await actions.draftRole({
        name: form ? formText(new FormData(form), "name") : "",
        notes: value,
      })

      setBefore(value)
      setValue(draft)
    } catch (cause) {
      setError(errorMessage(cause, "Could not write the role"))
    } finally {
      setBusy(false)
    }
  }

  function onUndo() {
    if (before === null) return

    setValue(before)
    setBefore(null)
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>Role</Label>
        <span className="flex items-center gap-1">
          {before === null ? null : (
            <Button type="button" variant="ghost" size="xs" onClick={onUndo}>
              <Undo2 aria-hidden="true" />
              Undo
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={() => void onWrite()}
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
        ref={field}
        id={id}
        name="role"
        maxLength={2000}
        rows={rows}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
      />
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Empty or a few words: AI writes the instructions. Longer text: AI reformats it, keeping
          everything.
        </p>
      )}
    </div>
  )
}
