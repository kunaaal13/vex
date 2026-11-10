import { errorMessage } from "@kriyabot/shared/errors"
import { useSelector } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { MarkdownEditor } from "@/shared/ui/markdown-editor"

import { SettingsHeader } from "./settings-layout"

const PLACEHOLDER = `# About me

- Name: …
- Work: …
- Timezone: …
- I like answers that are …`

/** USER.md: shared server snapshot loads before mounting its draft-owning editor. */
export function MemoryPage() {
  const { userId } = useHubActions()

  const memory = useQuery(hubQueries.userMemory(userId))

  return (
    <>
      <SettingsHeader
        title="Memory"
        description="What every bot knows about you. It goes into each bot's instructions; bots can add to it too, after asking."
      />
      {memory.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(memory.error, "Could not load memory. Try again.")}
        </p>
      ) : null}
      {memory.data ? (
        <MemoryEditor body={memory.data.body} />
      ) : (
        <Delayed>
          <p className="text-sm text-muted-foreground">Loading…</p>
        </Delayed>
      )}
    </>
  )
}

function MemoryEditor({ body }: { body: string }) {
  const { actions } = useHubActions()

  const save = useActionMutation({
    mutationFn: actions.setUserMemory,
    successMessage: "Memory saved",
    errorMessage: "Could not save memory",
  })

  const form = useAppForm({
    defaultValues: { body },
    onSubmit: async ({ value, formApi }) => {
      await save.mutateAsync(value.body)

      // A late save must not erase text entered while the request was running.
      if (formApi.state.values.body === value.body) formApi.reset(value)
    },
  })

  const dirty = useSelector(form.store, (state) => !state.isDefaultValue)

  useUnsavedChanges(dirty)

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <form.Field name="body">
        {(field) => (
          <MarkdownEditor
            label="USER.md"
            value={field.state.value}
            onChange={field.handleChange}
            placeholder={PLACEHOLDER}
            empty="Your bots know nothing about you yet. Click to write who you are and how you like answers."
            footer={
              <>
                {dirty ? (
                  <span className="text-xs text-muted-foreground">Unsaved changes</span>
                ) : null}
                {dirty ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={save.isPending}
                    onClick={() => form.reset({ body })}
                  >
                    Discard
                  </Button>
                ) : null}
                <Button type="submit" size="sm" disabled={!dirty || save.isPending}>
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
