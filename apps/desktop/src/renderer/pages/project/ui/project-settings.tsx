import { branchPrefixProblem } from "@kriyabot/projects/worktree-names"
import type { Project } from "@kriyabot/protocol/projects"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"
import { Loader2 } from "@/shared/ui/icons"
import { SettingsCard, SettingsSection } from "@/shared/ui/settings-panel"

/** The form's values: plain fields the controls edit. */
interface SettingsValues {
  setupCommand: string
  branchPrefix: string
}

/** A project's settings as the form starts with them. */
function valuesOf(project: Project): SettingsValues {
  return { setupCommand: project.setupCommand ?? "", branchPrefix: project.branchPrefix }
}

/**
 * A project's settings: the setup command new worktrees run and their branch prefix. Who works
 * here is the team, on the project's page above.
 */
export function ProjectSettings({ project }: { project: Project }) {
  const { actions } = useHubActions()

  const save = useActionMutation({
    mutationFn: actions.setProjectSettings,
    successMessage: "Project settings saved",
    errorMessage: "Could not save the project's settings",
  })

  const form = useAppForm({
    defaultValues: valuesOf(project),
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        projectId: project.id,
        setupCommand: value.setupCommand.trim() || null,
        branchPrefix: value.branchPrefix.trim(),
      })
    },
  })

  const busy = save.isPending

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <SettingsSection title="Worktrees" className="not-first:mt-0">
        {/* One row per field with its hint, so the card's dividers fall between fields. */}
        <SettingsCard>
          <div className="grid gap-2 p-3">
            <form.AppField name="setupCommand">
              {(field) => (
                <field.TextField
                  label="Setup command"
                  placeholder="bun install"
                  maxLength={2000}
                  readOnly={busy}
                />
              )}
            </form.AppField>
            <p className="text-xs text-muted-foreground">
              Runs in each new worktree before its first reply; if it fails, the worktree is removed
              and the reply can be tried again.
            </p>
          </div>
          <div className="grid gap-2 p-3">
            <form.AppField
              name="branchPrefix"
              validators={{
                onChange: ({ value }) => branchPrefixProblem(value.trim()) ?? undefined,
              }}
            >
              {(field) => (
                <field.TextField
                  label="Branch prefix"
                  placeholder="kriya/"
                  maxLength={40}
                  readOnly={busy}
                />
              )}
            </form.AppField>
            <p className="text-xs text-muted-foreground">
              A new worktree&apos;s branch is this, then the bot and chat. Chats that already have a
              worktree keep their branch.
            </p>
          </div>
        </SettingsCard>
      </SettingsSection>

      <form.Subscribe
        selector={(state) => [state.canSubmit, state.isDefaultValue, state.isSubmitting]}
      >
        {([canSubmit, unchanged, submitting]) => (
          <Button
            type="submit"
            className="justify-self-end"
            disabled={!canSubmit || unchanged || submitting}
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            Save settings
          </Button>
        )}
      </form.Subscribe>
    </form>
  )
}
