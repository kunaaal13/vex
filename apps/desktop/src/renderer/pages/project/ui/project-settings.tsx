import { engineById } from "@kriyabot/engines/catalog"
import { branchPrefixProblem } from "@kriyabot/projects/worktree-names"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Project, ProjectEngine } from "@kriyabot/protocol/projects"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Loader2 } from "@/shared/ui/icons"
import { SettingsCard, SettingsSection } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

/** The engines a project can let in, with their names, in the order the form lists them. */
const ENGINES = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
] as const satisfies readonly { id: ProjectEngine; label: string }[]

/** The form's values: plain fields the controls edit. */
interface SettingsValues {
  setupCommand: string
  branchPrefix: string
  /** Every CLI bot on the runner, or only `botIds`. */
  everyBot: boolean
  botIds: number[]
  engineIds: ProjectEngine[]
}

/** A project's settings as the form starts with them. */
function valuesOf(project: Project, bots: readonly Bot[]): SettingsValues {
  return {
    setupCommand: project.setupCommand ?? "",
    branchPrefix: project.branchPrefix,
    everyBot: project.botIds === null,
    botIds: project.botIds ?? bots.map((bot) => bot.id),
    engineIds: project.engineIds ?? ENGINES.map((engine) => engine.id),
  }
}

/** The engine's short name for a bot's row. */
const engineName = (bot: Bot) => engineById(bot.engineId)?.label.split(" (")[0] ?? bot.engineId

/**
 * A project's settings: the setup command new worktrees run, their branch prefix, and which of
 * the CLI bots on its computer (and which engines) may work in it.
 */
export function ProjectSettings({ project, bots }: { project: Project; bots: readonly Bot[] }) {
  const { actions } = useHubActions()

  const save = useActionMutation({
    mutationFn: actions.setProjectSettings,
    successMessage: "Project settings saved",
    errorMessage: "Could not save the project's settings",
  })

  const form = useAppForm({
    defaultValues: valuesOf(project, bots),
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        projectId: project.id,
        setupCommand: value.setupCommand.trim() || null,
        branchPrefix: value.branchPrefix.trim(),
        botIds: value.everyBot ? null : value.botIds,
        engineIds: value.engineIds.length === ENGINES.length ? null : value.engineIds,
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

      <SettingsSection title="Who can work here">
        <form.Field
          name="engineIds"
          validators={{
            onChange: ({ value }) =>
              value.length === 0 ? "Let at least one engine in." : undefined,
          }}
        >
          {(field) => (
            <SettingsCard>
              {ENGINES.map((engine) => (
                <div key={engine.id} className="flex items-center gap-2.5 px-3 py-2">
                  <span className="min-w-0 flex-1 text-md font-medium">{engine.label}</span>
                  <Switch
                    aria-label={`${engine.label} bots may work here`}
                    checked={field.state.value.includes(engine.id)}
                    disabled={busy}
                    onCheckedChange={(on) =>
                      field.handleChange(
                        on
                          ? [...field.state.value, engine.id]
                          : field.state.value.filter((id) => id !== engine.id),
                      )
                    }
                  />
                </div>
              ))}
              {field.state.meta.errors.length > 0 ? (
                <p role="alert" className="px-3 pb-2 text-xs text-destructive">
                  Let at least one engine in.
                </p>
              ) : null}
            </SettingsCard>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.everyBot}>
          {(everyBot) => (
            <SettingsCard>
              <form.Field name="everyBot">
                {(field) => (
                  <div className="flex items-center gap-2.5 px-3 py-2">
                    <span className="min-w-0 flex-1 text-md font-medium">
                      Every Codex and Claude Code bot on this computer
                    </span>
                    <Switch
                      aria-label="Every bot on this computer may work here"
                      checked={field.state.value}
                      disabled={busy}
                      onCheckedChange={field.handleChange}
                    />
                  </div>
                )}
              </form.Field>
              {everyBot ? null : (
                <form.Field name="botIds">
                  {(field) =>
                    bots.map((bot) => (
                      <div key={bot.id} className="flex items-center gap-2.5 px-3 py-2">
                        <BotAvatar avatar={bot.avatar} size={24} />
                        <span className="min-w-0 flex-1 truncate text-md">{bot.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {engineName(bot)}
                        </span>
                        <Switch
                          aria-label={`${bot.name} may work here`}
                          checked={field.state.value.includes(bot.id)}
                          disabled={busy}
                          onCheckedChange={(on) =>
                            field.handleChange(
                              on
                                ? [...field.state.value, bot.id]
                                : field.state.value.filter((id) => id !== bot.id),
                            )
                          }
                        />
                      </div>
                    ))
                  }
                </form.Field>
              )}
            </SettingsCard>
          )}
        </form.Subscribe>
        <p className="px-1 text-xs text-muted-foreground">
          A chat already in the project stops at its next message if its bot is no longer let in.
        </p>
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
