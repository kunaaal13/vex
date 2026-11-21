import { useSelector } from "@tanstack/react-form"
import { type ReactNode, useState } from "react"

import type { UserMemory, WriteUserMemoryResult } from "@/shared/api/user-memory"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { resetIfUnchanged } from "@/shared/lib/form-reset"
import { Button } from "@/shared/ui/button"
import { Loader2 } from "@/shared/ui/icons"
import { MarkdownEditor } from "@/shared/ui/markdown-editor"

const PLACEHOLDER = `# About me

- Name: …
- Work: …
- Timezone: …
- I like answers that are …`

/** One save: the new body and the version it replaces. */
export interface MemorySave {
  body: string
  expectedUpdatedAt: number | null
}

/** Saving was refused: USER.md changed after the editor loaded it. */
class MemoryConflictError extends Error {
  constructor() {
    super("USER.md changed since you opened it. Load the latest version, then save again.")
    this.name = "MemoryConflictError"
  }
}

/**
 * Edits USER.md. An unedited editor follows the latest version; the first edit pins the version
 * it started from, and saving is refused if USER.md changed since (a bot may have written it),
 * until the user loads the latest version. A bot's write is never silently overwritten.
 */
export function MemoryEditor({
  latest,
  write,
  publish,
  history,
}: {
  latest: UserMemory
  /** Saves `body` only if USER.md is still at `expectedUpdatedAt`. */
  write: (input: MemorySave) => Promise<WriteUserMemoryResult>
  /** Shares a version the server returned with every observer of USER.md. */
  publish: (memory: UserMemory) => void
  /** The version history control, shown inside the editor card. */
  history?: ReactNode
}) {
  const save = useActionMutation({
    mutationFn: async (input: MemorySave) => {
      const result = await write(input)

      if (result.status === "conflict") {
        // Show the newer version so the editor offers to load it.
        publish(result.memory)

        throw new MemoryConflictError()
      }

      return result.memory
    },
    successMessage: "Memory saved",
    errorMessage: "Could not save memory",
  })

  const [pinned, setPinned] = useState<UserMemory | null>(null)

  const basedOn = pinned ?? latest
  const stale = latest.updatedAt !== basedOn.updatedAt

  const form = useAppForm({
    defaultValues: { body: basedOn.body },
    onSubmit: async ({ value, formApi }) => {
      const saved = await save.mutateAsync({
        body: value.body,
        expectedUpdatedAt: basedOn.updatedAt,
      })

      // Text typed while saving stays a draft on top of the saved version.
      const reset = resetIfUnchanged(formApi, value)

      setPinned(reset ? null : saved)
      publish(saved)
    },
  })

  const dirty = useSelector(form.store, (state) => !state.isDefaultValue)

  useUnsavedChanges(dirty)

  function onEdit() {
    if (!pinned) setPinned(latest)
  }

  function loadLatest() {
    form.reset({ body: latest.body })
    setPinned(null)
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      {stale ? (
        <output className="flex flex-wrap items-center gap-2 text-xs text-warning-text">
          USER.md changed since you opened it, maybe by a bot. Your draft has not been saved.
          <Button type="button" variant="outline" size="sm" onClick={loadLatest}>
            Load latest version
          </Button>
        </output>
      ) : null}
      <form.Field name="body">
        {(field) => (
          <MarkdownEditor
            label="USER.md"
            value={field.state.value}
            onChange={(body) => {
              onEdit()
              field.handleChange(body)
            }}
            placeholder={PLACEHOLDER}
            empty="Your bots know nothing about you yet. Click to write who you are and how you like answers."
            footer={
              <>
                {history ? <span className="mr-auto">{history}</span> : null}
                {dirty ? (
                  <span className="text-xs text-muted-foreground">Unsaved changes</span>
                ) : null}
                {dirty ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={save.isPending}
                    onClick={loadLatest}
                  >
                    Discard
                  </Button>
                ) : null}
                <Button type="submit" size="sm" disabled={!dirty || stale || save.isPending}>
                  {save.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                  Save
                </Button>
              </>
            }
          />
        )}
      </form.Field>
    </form>
  )
}
